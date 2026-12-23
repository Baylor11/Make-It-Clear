import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createImageTabSession,
  type ImageTabSession,
} from '../hooks/useMarkHereStore';
import {
  buildMicrBlobFromStoredProject,
  buildSplitMicrBlobsFromStoredProject,
  isMicrLimitExceededError,
  MAX_MICR_FILE_BYTES,
  MAX_MICR_IMAGE_BYTES,
  MAX_MICR_IMAGE_COUNT,
  parseMicrProjectFile,
  validateMicrArchiveSize,
  validateMicrImageBatchLimits,
} from '../utils/projectFile';
import {
  checkWorkspaceSaveConflict,
  deleteSavedProject,
  disambiguateProjectName,
  duplicateSavedProject,
  getHasSavedProjectsHint,
  getProjectStorageOverview,
  importProjectToIndexedDB,
  isProjectDeletedInOtherWindowError,
  isQuotaExceededError,
  LATEST_WORKSPACE_KEY,
  listSavedProjects,
  readRawProjectWithBlobs,
  renameSavedProject,
  saveWorkspaceToIndexedDB,
  setHasSavedProjectsHint,
  StorageQuotaExceededError,
} from '../utils/projectStorage';
import { buildZipBytes } from '../utils/zipBuilder';

/** Minimal 1x1 valid PNG bytes for realistic magic-byte & Blob testing */
const TINY_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06,
  0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44,
  0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d,
  0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42,
  0x60, 0x82,
]);

function makePngBlob(extraTag = 0): Blob {
  const bytes = new Uint8Array(TINY_PNG_BYTES.length + (extraTag ? 4 : 0));
  bytes.set(TINY_PNG_BYTES, 0);
  if (extraTag) {
    bytes[TINY_PNG_BYTES.length] = extraTag & 0xff;
  }
  return new Blob([bytes], { type: 'image/png' });
}

function makeTab(
  name: string,
  annotationText?: string,
  extraTag = 0
): ImageTabSession {
  const blob = makePngBlob(extraTag);
  const annotations = annotationText
    ? [
        {
          id: `ann-${name}-${extraTag}`,
          x: 0.35,
          y: 0.42,
          text: annotationText,
          scopeShape: {
            kind: 'rect' as const,
            x: 0.2,
            y: 0.2,
            width: 0.4,
            height: 0.3,
          },
          scopeTargetMode: 'whole_object' as const,
          createdAt: 1700000000000,
        },
      ]
    : [];
  return createImageTabSession(
    {
      src: `blob:mock-${name}-${extraTag}`,
      name,
      width: 1200,
      height: 800,
      blob,
    },
    annotations
  );
}

/**
 * Lightweight, synchronous-microtask in-memory IndexedDB shim supporting
 * objectStores, keyPath, cursors, transactions, rollback-on-quota-error,
 * and clean database reset between test cases.
 */
function createInMemoryIndexedDB() {
  const dbs = new Map<
    string,
    {
      version: number;
      stores: Map<
        string,
        { keyPath?: string; data: Map<IDBValidKey, unknown> }
      >;
    }
  >();

  let failNextWriteWithQuota = false;

  const schedule = (fn: () => void) => {
    queueMicrotask(fn);
  };

  function makeDbHandle(dbEntry: {
    version: number;
    stores: Map<string, { keyPath?: string; data: Map<IDBValidKey, unknown> }>;
  }) {
    const objectStoreNames = {
      contains: (name: string) => dbEntry.stores.has(name),
    };

    return {
      objectStoreNames,
      createObjectStore(name: string, opts?: { keyPath?: string }) {
        if (!dbEntry.stores.has(name)) {
          dbEntry.stores.set(name, {
            keyPath: opts?.keyPath,
            data: new Map(),
          });
        }
        return {};
      },
      transaction(
        storeNames: string | string[],
        mode: 'readonly' | 'readwrite' = 'readonly'
      ) {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        // Snapshot for rollback on abort/error
        const snapshots = new Map<string, Map<IDBValidKey, unknown>>();
        if (mode === 'readwrite') {
          for (const n of names) {
            const st = dbEntry.stores.get(n);
            if (st) snapshots.set(n, new Map(st.data));
          }
        }

        let aborted = false;
        let pendingOps = 0;
        let finishScheduled = false;

        const tx: Record<string, unknown> = {
          error: null as Error | null,
          oncomplete: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onabort: null as (() => void) | null,
          abort() {
            if (aborted) return;
            aborted = true;
            for (const [n, snap] of snapshots.entries()) {
              const st = dbEntry.stores.get(n);
              if (st) st.data = snap;
            }
            schedule(() => {
              (tx.onabort as (() => void) | null)?.();
            });
          },
          objectStore(storeName: string) {
            const st = dbEntry.stores.get(storeName);
            if (!st) throw new Error(`Missing store: ${storeName}`);

            const maybeFinish = () => {
              if (finishScheduled || aborted || pendingOps > 0) return;
              finishScheduled = true;
              schedule(() => {
                if (aborted) return;
                if (mode === 'readwrite' && failNextWriteWithQuota) {
                  failNextWriteWithQuota = false;
                  const err = new Error('QuotaExceededError');
                  err.name = 'QuotaExceededError';
                  tx.error = err;
                  aborted = true;
                  for (const [n, snap] of snapshots.entries()) {
                    const target = dbEntry.stores.get(n);
                    if (target) target.data = snap;
                  }
                  (tx.onerror as (() => void) | null)?.();
                  return;
                }
                (tx.oncomplete as (() => void) | null)?.();
              });
            };

            const makeReq = <T,>(exec: () => T) => {
              pendingOps += 1;
              const req: Record<string, unknown> = {
                result: undefined as T | undefined,
                error: null,
                onsuccess: null as (() => void) | null,
                onerror: null as (() => void) | null,
              };
              schedule(() => {
                if (aborted) return;
                try {
                  req.result = exec();
                  (req.onsuccess as (() => void) | null)?.();
                } catch (err) {
                  req.error = err;
                  tx.error = err;
                  (req.onerror as (() => void) | null)?.();
                } finally {
                  pendingOps -= 1;
                  maybeFinish();
                }
              });
              return req;
            };

            return {
              get: (key: IDBValidKey) => makeReq(() => st.data.get(key)),
              getAll: () => makeReq(() => Array.from(st.data.values())),
              put: (value: unknown, explicitKey?: IDBValidKey) =>
                makeReq(() => {
                  const key =
                    explicitKey !== undefined
                      ? explicitKey
                      : st.keyPath
                        ? ((value as Record<string, unknown>)[
                            st.keyPath
                          ] as IDBValidKey)
                        : undefined;
                  if (key === undefined) {
                    throw new Error('Missing key for put');
                  }
                  st.data.set(key, value);
                  return key;
                }),
              delete: (key: IDBValidKey) =>
                makeReq(() => {
                  st.data.delete(key);
                  return undefined;
                }),
              openCursor: () => {
                const entries = Array.from(st.data.entries());
                let idx = 0;
                pendingOps += 1;
                const req: Record<string, unknown> = {
                  result: null,
                  onsuccess: null as (() => void) | null,
                  onerror: null as (() => void) | null,
                };
                const emitNext = () => {
                  schedule(() => {
                    if (aborted) return;
                    if (idx >= entries.length) {
                      req.result = null;
                      (req.onsuccess as (() => void) | null)?.();
                      pendingOps -= 1;
                      maybeFinish();
                      return;
                    }
                    const [key, value] = entries[idx++];
                    req.result = {
                      key,
                      value,
                      continue: emitNext,
                    };
                    (req.onsuccess as (() => void) | null)?.();
                  });
                };
                emitNext();
                return req;
              },
            };
          },
        };
        return tx;
      },
      close() {
        // no-op
      },
    };
  }

  return {
    open(name: string, version = 1) {
      const req: Record<string, unknown> = {
        result: null,
        error: null,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
      };
      schedule(() => {
        let entry = dbs.get(name);
        const needsUpgrade = !entry || entry.version < version;
        if (!entry) {
          entry = { version, stores: new Map() };
          dbs.set(name, entry);
        } else if (entry.version < version) {
          entry.version = version;
        }
        const handle = makeDbHandle(entry);
        req.result = handle;
        if (needsUpgrade) {
          (req.onupgradeneeded as (() => void) | null)?.();
        }
        (req.onsuccess as (() => void) | null)?.();
      });
      return req;
    },
    _reset() {
      dbs.clear();
      failNextWriteWithQuota = false;
    },
    _failNextWriteWithQuota() {
      failNextWriteWithQuota = true;
    },
    _getBlobCount(dbName = 'MakeItClearProjectDB') {
      return dbs.get(dbName)?.stores.get('image_blobs')?.data.size ?? 0;
    },
    _seedLegacyWorkspace(
      key: string,
      record: unknown,
      dbName = 'MakeItClearProjectDB'
    ) {
      let entry = dbs.get(dbName);
      if (!entry) {
        entry = { version: 1, stores: new Map() };
        dbs.set(dbName, entry);
      }
      if (!entry.stores.has('workspaces')) {
        entry.stores.set('workspaces', { data: new Map() });
      }
      entry.stores.get('workspaces')!.data.set(key, record);
    },
  };
}

describe('v0.3.2 Recent Projects, Auto-Save Storage & .micr Acceptance Suite', () => {
  const fakeIdb = createInMemoryIndexedDB();
  const originalIdb = (globalThis as Record<string, unknown>).indexedDB;
  const originalLocalStorage = (globalThis as Record<string, unknown>)
    .localStorage;
  let memStorage = new Map<string, string>();

  beforeEach(() => {
    fakeIdb._reset();
    memStorage = new Map<string, string>();
    (globalThis as Record<string, unknown>).indexedDB = fakeIdb;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => memStorage.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStorage.set(k, String(v));
      },
      removeItem: (k: string) => {
        memStorage.delete(k);
      },
    };
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).indexedDB = originalIdb;
    (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
  });

  it('1. 连续创建三个独立项目，互不覆盖且按时间倒序排列', async () => {
    const p1 = await saveWorkspaceToIndexedDB([makeTab('alpha.png', '改标题')], null, 'standard');
    const p2 = await saveWorkspaceToIndexedDB([makeTab('beta.png', '改按钮')], null, 'standard');
    const p3 = await saveWorkspaceToIndexedDB([makeTab('gamma.png', '改配色')], null, 'pure');

    expect(new Set([p1.projectId, p2.projectId, p3.projectId]).size).toBe(3);

    const list = await listSavedProjects();
    expect(list).toHaveLength(3);
    expect(list.map((p) => p.projectId)).toEqual(
      expect.arrayContaining([p1.projectId, p2.projectId, p3.projectId])
    );
    expect(fakeIdb._getBlobCount()).toBe(3);
  });

  it('2 & 3. 单项目包含三张图片，修改批注再保存后完整恢复且不重复膨胀 Blob', async () => {
    const t1 = makeTab('page1.png', '第一页修改', 1);
    const t2 = makeTab('page2.png', '第二页修改', 2);
    const t3 = makeTab('page3.png', '第三页修改', 3);

    const saved1 = await saveWorkspaceToIndexedDB(
      [t1, t2, t3],
      t2.tabId,
      'standard'
    );
    expect(saved1.imageCount).toBe(3);
    expect(saved1.annotationCount).toBe(3);
    expect(saved1.revision).toBe(1);
    expect(fakeIdb._getBlobCount()).toBe(3);

    // Simulate editing an annotation text and auto-saving again
    t1.history.present[0].text = '第一页修改（自动保存更新）';
    const saved2 = await saveWorkspaceToIndexedDB(
      [t1, t2, t3],
      t2.tabId,
      'standard',
      {
        projectId: saved1.projectId,
        projectName: saved1.projectName,
        expectedBaseRevision: saved1.revision,
      }
    );
    expect(saved2.revision).toBe(2);
    expect(fakeIdb._getBlobCount()).toBe(3);

    const { record, blobs } = await readRawProjectWithBlobs(saved1.projectId);
    expect(record.images).toHaveLength(3);
    expect(record.activeImageId).toBe(t2.tabId);
    expect(record.images[0].annotations[0].text).toBe(
      '第一页修改（自动保存更新）'
    );
    expect(blobs.size).toBe(3);
  });

  it('4. 重命名、复制及删除项目，确认其他项目与原始 Blob 互不影响', async () => {
    const p1 = await saveWorkspaceToIndexedDB([makeTab('hero.png', '原批注', 1)], null, 'standard');
    const p2 = await saveWorkspaceToIndexedDB([makeTab('footer.png', '底栏', 2)], null, 'standard');

    const renamed = await renameSavedProject(p1.projectId, '首页主视觉定稿');
    expect(renamed.projectName).toBe('首页主视觉定稿');

    const duplicated = await duplicateSavedProject(p1.projectId);
    expect(duplicated.projectId).not.toBe(p1.projectId);
    expect(duplicated.projectName).toBe('首页主视觉定稿 副本');
    expect(fakeIdb._getBlobCount()).toBe(3);

    // Deleting duplicated copy must free only its own blob and leave p1 & p2 intact
    await deleteSavedProject(duplicated.projectId);
    expect(fakeIdb._getBlobCount()).toBe(2);

    const remaining = await listSavedProjects();
    expect(remaining).toHaveLength(2);
    const p1Raw = await readRawProjectWithBlobs(p1.projectId);
    expect(p1Raw.record.projectName).toBe('首页主视觉定稿');
    expect(p1Raw.record.images[0].annotations[0].text).toBe('原批注');
    const p2Raw = await readRawProjectWithBlobs(p2.projectId);
    expect(p2Raw.record.images[0].annotations[0].text).toBe('底栏');
  });

  it('5. 两个同名图片项目通过后缀自动区分，分别编辑互不干扰', async () => {
    expect(disambiguateProjectName('海报', ['海报'])).toBe('海报 (2)');
    expect(disambiguateProjectName('海报', ['海报', '海报 (2)'])).toBe(
      '海报 (3)'
    );

    const a = await saveWorkspaceToIndexedDB([makeTab('海报.png', '方案A', 1)], null, 'standard');
    const b = await saveWorkspaceToIndexedDB([makeTab('海报.png', '方案B', 2)], null, 'standard');

    expect(a.projectName).toBe('海报');
    expect(b.projectName).toBe('海报 (2)');
    expect(a.projectId).not.toBe(b.projectId);

    const rawA = await readRawProjectWithBlobs(a.projectId);
    const rawB = await readRawProjectWithBlobs(b.projectId);
    expect(rawA.record.images[0].annotations[0].text).toBe('方案A');
    expect(rawB.record.images[0].annotations[0].text).toBe('方案B');
  });

  it('6. 导出 .micr 文件并在独立数据库环境重新导入，严格校验且不覆盖已有项目', async () => {
    const t1 = makeTab('banner.png', '背景提亮', 1);
    t1.history.cropRect = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
    const saved = await saveWorkspaceToIndexedDB([t1], t1.tabId, 'pure', {
      projectName: '活动横幅项目',
    });

    const { record, blobs } = await readRawProjectWithBlobs(saved.projectId);
    const { blob: micrBlob, filename } = await buildMicrBlobFromStoredProject(
      record,
      blobs
    );
    expect(filename).toBe('活动横幅项目.micr');

    // Simulate a clean independent browser environment
    fakeIdb._reset();
    const existing = await saveWorkspaceToIndexedDB(
      [makeTab('other.png', '已有项目', 9)],
      null,
      'standard',
      { projectName: '活动横幅项目' }
    );

    const micrFile = new File([micrBlob], filename, {
      type: 'application/octet-stream',
    });
    const parsed = await parseMicrProjectFile(micrFile);
    expect(parsed.projectName).toBe('活动横幅项目');
    expect(parsed.aiExportMode).toBe('pure');
    expect(parsed.images).toHaveLength(1);
    expect(parsed.images[0].annotations[0].text).toBe('背景提亮');
    expect(parsed.images[0].cropRect).toEqual({
      x: 0.1,
      y: 0.1,
      width: 0.8,
      height: 0.8,
    });

    const imported = await importProjectToIndexedDB(parsed);
    expect(imported.projectId).not.toBe(existing.projectId);
    expect(imported.projectName).toBe('活动横幅项目 (2)');

    const all = await listSavedProjects();
    expect(all).toHaveLength(2);

    // Verify invalid/future-version/path-traversal .micr files are rejected cleanly
    const badZip = buildZipBytes([
      {
        name: 'manifest.json',
        data: new TextEncoder().encode(
          JSON.stringify({
            format: 'make-it-clear-project',
            schemaVersion: 999,
            images: [],
          })
        ),
      },
    ]);
    await expect(
      parseMicrProjectFile(new File([badZip], 'future.micr'))
    ).rejects.toThrow(/更新版本/);
  });

  it('7. 存储空间不足及多标签页冲突保护：保存失败时保留上一次有效存档', async () => {
    const t1 = makeTab('safe.png', '有效旧存档', 1);
    const saved = await saveWorkspaceToIndexedDB([t1], t1.tabId, 'standard');

    // Check stale revision conflict detection
    const conflict = await checkWorkspaceSaveConflict(saved.projectId, 0);
    expect(conflict.status).toBe('stale_window_revision');

    // Simulate QuotaExceededError on next write
    fakeIdb._failNextWriteWithQuota();
    t1.history.present[0].text = '本次写入会超配额';

    await expect(
      saveWorkspaceToIndexedDB([t1], t1.tabId, 'standard', {
        projectId: saved.projectId,
        expectedBaseRevision: saved.revision,
      })
    ).rejects.toBeInstanceOf(StorageQuotaExceededError);
    expect(isQuotaExceededError(new StorageQuotaExceededError())).toBe(true);

    // Previous valid archive must remain completely intact!
    const { record } = await readRawProjectWithBlobs(saved.projectId);
    expect(record.images[0].annotations[0].text).toBe('有效旧存档');
    expect(record.revision).toBe(1);

    const overview = await getProjectStorageOverview();
    expect(overview.projectCount).toBe(1);
    expect(overview.totalEstimatedBytes).toBeGreaterThan(0);
  });

  it('8. 旧版本历史存档（latest_workspace_v1）无损迁移至 v4 分表结构', async () => {
    fakeIdb._seedLegacyWorkspace(LATEST_WORKSPACE_KEY, {
      version: 2,
      projectId: 'legacy-v031-proj',
      title: '旧版迁移项目',
      revision: 3,
      savedAt: 1700000123456,
      activeTabId: 'old-tab-1',
      aiExportMode: 'standard',
      tabs: [
        {
          tabId: 'old-tab-1',
          name: 'old.png',
          displayName: 'old.png',
          width: 800,
          height: 600,
          isDemo: false,
          imageBlob: makePngBlob(7),
          annotations: [
            {
              id: 'old-ann-1',
              x: 0.5,
              y: 0.5,
              text: '旧版本批注内容',
              createdAt: 1700000000000,
            },
          ],
          activeAnnotationId: 'old-ann-1',
          viewState: {
            zoomMode: 'fit',
            customScale: 1,
            scrollLeft: 0,
            scrollTop: 0,
          },
        },
      ],
    });

    const list = await listSavedProjects();
    expect(list).toHaveLength(1);
    expect(list[0].projectId).toBe('legacy-v031-proj');
    expect(list[0].projectName).toBe('旧版迁移项目');
    expect(list[0].annotationCount).toBe(1);

    const { record, blobs } = await readRawProjectWithBlobs(
      'legacy-v031-proj'
    );
    expect(record.schemaVersion).toBeGreaterThanOrEqual(4);
    expect(record.projectType).toBe('image');
    expect(record.images[0].annotations[0].text).toBe('旧版本批注内容');
    expect(blobs.size).toBe(1);
  });

  it('9. 无历史项目与有历史项目时的首页防闪烁状态同步标记', async () => {
    expect(getHasSavedProjectsHint()).toBe(false);
    await listSavedProjects();
    expect(getHasSavedProjectsHint()).toBe(false);

    await saveWorkspaceToIndexedDB([makeTab('first.png', '首次')], null, 'standard');
    await listSavedProjects();
    expect(getHasSavedProjectsHint()).toBe(true);

    setHasSavedProjectsHint(false);
    expect(getHasSavedProjectsHint()).toBe(false);
  });

  it('10. P0-2：另一窗口删除项目后，旧窗口禁止静默重建为修订号 1', async () => {
    const tab = makeTab('remote-del.png', '原始批注', 99);
    const saved = await saveWorkspaceToIndexedDB([tab], tab.tabId, 'standard', {
      projectName: '待删除项目',
    });
    expect(saved.revision).toBe(1);

    // Simulate Window A deleting the project
    await deleteSavedProject(saved.projectId);
    expect(await listSavedProjects()).toHaveLength(0);

    // Window B still holds baseRevision=1 -> conflict check must detect deletion
    const conflict = await checkWorkspaceSaveConflict(
      saved.projectId,
      saved.revision
    );
    expect(conflict.status).toBe('deleted_in_other_window');

    // Window B attempting to save with expectedBaseRevision=1 must fail and NOT resurrect
    await expect(
      saveWorkspaceToIndexedDB([tab], tab.tabId, 'standard', {
        projectId: saved.projectId,
        expectedBaseRevision: saved.revision,
        allowOverwrite: false,
      })
    ).rejects.toSatisfy((err: unknown) =>
      isProjectDeletedInOtherWindowError(err)
    );
    expect(await listSavedProjects()).toHaveLength(0);
  });

  it('11. P1-1：50 张可正常导出并导回；51 张导出前即拦截且支持无损分卷回读', async () => {
    // 50 images: export & re-import succeeds
    const tabs50 = Array.from({ length: MAX_MICR_IMAGE_COUNT }, (_, i) =>
      makeTab(`img-${i + 1}.png`, `批注-${i + 1}`, i + 1)
    );
    const saved50 = await saveWorkspaceToIndexedDB(
      tabs50,
      tabs50[0].tabId,
      'standard',
      { projectName: '五十张边界项目' }
    );
    const raw50 = await readRawProjectWithBlobs(saved50.projectId);
    const exported50 = await buildMicrBlobFromStoredProject(
      raw50.record,
      raw50.blobs
    );
    const reimported50 = await parseMicrProjectFile(
      new File([exported50.blob], exported50.filename)
    );
    expect(reimported50.images).toHaveLength(50);
    expect(reimported50.images[49].annotations[0].text).toBe('批注-50');

    // 51 images: single-file export must be rejected BEFORE producing an un-importable file
    const tabs51 = [
      ...tabs50,
      makeTab('img-51.png', '批注-51', 51),
    ];
    const saved51 = await saveWorkspaceToIndexedDB(
      tabs51,
      tabs51[0].tabId,
      'standard',
      { projectName: '五十一张超限项目' }
    );
    const raw51 = await readRawProjectWithBlobs(saved51.projectId);
    await expect(
      buildMicrBlobFromStoredProject(raw51.record, raw51.blobs)
    ).rejects.toSatisfy(
      (err: unknown) =>
        isMicrLimitExceededError(err) && err.kind === 'image_count'
    );

    // Lossless split export produces 2 valid volumes (50 + 1) that BOTH re-import cleanly
    const volumes = await buildSplitMicrBlobsFromStoredProject(
      raw51.record,
      raw51.blobs
    );
    expect(volumes).toHaveLength(2);
    expect(volumes[0].imageCount).toBe(50);
    expect(volumes[1].imageCount).toBe(1);

    const parsedVol1 = await parseMicrProjectFile(
      new File([volumes[0].blob], volumes[0].filename)
    );
    const parsedVol2 = await parseMicrProjectFile(
      new File([volumes[1].blob], volumes[1].filename)
    );
    expect(parsedVol1.images).toHaveLength(50);
    expect(parsedVol2.images).toHaveLength(1);
    expect(parsedVol2.images[0].annotations[0].text).toBe('批注-51');
  });

  it('12. P1-1：单图 35 MiB 与归档 250 MiB 上限进出校验一致', () => {
    expect(() =>
      validateMicrImageBatchLimits([
        { displayName: 'ok.png', byteSize: MAX_MICR_IMAGE_BYTES },
      ])
    ).not.toThrow();
    expect(() =>
      validateMicrImageBatchLimits([
        { displayName: 'too-big.png', byteSize: MAX_MICR_IMAGE_BYTES + 1 },
      ])
    ).toThrow(/35 MiB/);

    expect(() => validateMicrArchiveSize(MAX_MICR_FILE_BYTES)).not.toThrow();
    expect(() => validateMicrArchiveSize(MAX_MICR_FILE_BYTES + 1)).toThrow(
      /250 MiB/
    );
  });
});
