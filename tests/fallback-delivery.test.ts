import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalFallbackServer } from '../src/mcp/localFallback';
import { MicSessionStore } from '../src/mcp/sessionStore';
import { resolveFallbackSubmitFeedback, type SubmitReceipt } from '../src/mcp/view/App';

async function postSubmit(
  urlStr: string,
  body: {
    imageVersion: string;
    revision: number;
    annotations: Array<{ id: string; x: number; y: number; text: string }>;
  }
): Promise<{ status: number; data: SubmitReceipt }> {
  const parsed = new URL(urlStr);
  const submitUrl = `${parsed.origin}/api/submit?token=${encodeURIComponent(
    parsed.searchParams.get('token') || ''
  )}`;
  const res = await fetch(submitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: parsed.origin,
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json()) as SubmitReceipt;
  return { status: res.status, data };
}

describe('Make It Clear v0.6.0-beta.2 — Browser Fallback Honest Delivery Status', () => {
  let tmpDataDir: string;
  let store: MicSessionStore;
  let fallback: LocalFallbackServer;

  beforeEach(() => {
    tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mic-fallback-delivery-'));
    store = new MicSessionStore(tmpDataDir);
    fallback = new LocalFallbackServer(
      store,
      () => '<!doctype html><html><head><title>MIC</title></head><body><div id="root"></div></body></html>'
    );
  });

  afterEach(() => {
    fallback.close();
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
  });

  it('1. 正常等待并提交: delivers to active waiter and marks deliveredToWaiter=true', async () => {
    const session = store.openSession({ demo: true });
    const url = await fallback.createSessionUrl(session.sessionId, true);

    const waiterPromise = fallback.waitForSubmission(session.sessionId, 5_000);
    expect(fallback.hasActiveWaiter(session.sessionId)).toBe(true);

    const { status, data } = await postSubmit(url, {
      imageVersion: session.imageVersion,
      revision: 1,
      annotations: [{ id: 'a1', x: 0.25, y: 0.5, text: '把第一根蓝柱改为绿色' }],
    });

    const delivered = await waiterPromise;
    expect(status).toBe(200);
    expect(delivered?.revision).toBe(1);
    expect(data.ok).toBe(true);
    expect(data.savedLocally).toBe(true);
    expect(data.deliveredToWaiter).toBe(true);
    expect(data.deliveredWaiterCount).toBe(1);
    expect(data.needsManualPrompt).toBe(false);
    expect(data.deliveryStatus).toBe('delivered_to_waiter');

    const ui = resolveFallbackSubmitFeedback(data);
    expect(ui.statusKind).toBe('ok');
    expect(ui.copyPrompt).toBeNull();
    expect(ui.statusMessage).toContain('自动交付');
  });

  it('2. 等待超时后提交: reports savedLocally=true, deliveredToWaiter=false, and requires manual prompt', async () => {
    const session = store.openSession({ demo: true });
    // Even though page was opened with autoDeliver=true, the waiter times out before submit
    const url = await fallback.createSessionUrl(session.sessionId, true);

    const timedOut = await fallback.waitForSubmission(session.sessionId, 35);
    expect(timedOut).toBeNull();
    expect(fallback.hasActiveWaiter(session.sessionId)).toBe(false);

    const { status, data } = await postSubmit(url, {
      imageVersion: session.imageVersion,
      revision: 1,
      annotations: [{ id: 'a1', x: 0.5, y: 0.5, text: '超时后提交的批注' }],
    });

    expect(status).toBe(200);
    expect(data.savedLocally).toBe(true);
    expect(data.deliveredToWaiter).toBe(false);
    expect(data.deliveredWaiterCount).toBe(0);
    expect(data.needsManualPrompt).toBe(true);
    expect(data.deliveryStatus).toBe('saved_local_manual_followup');
    expect(data.agentCommand).toContain(session.sessionId);
    expect(data.agentCommand).toContain('revision: 1');

    const ui = resolveFallbackSubmitFeedback(data);
    expect(ui.statusKind).toBe('warn');
    expect(ui.statusMessage).not.toContain('已自动发送');
    expect(ui.statusMessage).not.toContain('已自动交付');
    expect(ui.copyPrompt).toBe(data.agentCommand);
    expect(ui.copyPrompt).toContain(session.sessionId);
    expect(ui.copyPrompt).toContain('revision: 1');
  });

  it('3. 同一页面连续两次提交: 1st delivers to waiter, 2nd on same page shows manual follow-up prompt for rev 2', async () => {
    const session = store.openSession({ demo: true });
    const url = await fallback.createSessionUrl(session.sessionId, true);

    const waiterPromise = fallback.waitForSubmission(session.sessionId, 5_000);
    const first = await postSubmit(url, {
      imageVersion: session.imageVersion,
      revision: 1,
      annotations: [{ id: 'a1', x: 0.25, y: 0.5, text: '第一轮修改' }],
    });
    await waiterPromise;

    expect(first.data.deliveredToWaiter).toBe(true);
    expect(resolveFallbackSubmitFeedback(first.data).copyPrompt).toBeNull();

    // User edits on the SAME open browser page and submits rev 2 (no waiter is listening anymore)
    const second = await postSubmit(url, {
      imageVersion: session.imageVersion,
      revision: 2,
      annotations: [
        { id: 'a1', x: 0.25, y: 0.5, text: '第一轮修改' },
        { id: 'a2', x: 0.75, y: 0.5, text: '第二轮补充修改' },
      ],
    });

    expect(second.status).toBe(200);
    expect(second.data.savedLocally).toBe(true);
    expect(second.data.deliveredToWaiter).toBe(false);
    expect(second.data.needsManualPrompt).toBe(true);
    expect(second.data.deliveryStatus).toBe('saved_local_manual_followup');
    expect(second.data.revision).toBe(2);

    const ui2 = resolveFallbackSubmitFeedback(second.data);
    expect(ui2.statusKind).toBe('warn');
    expect(ui2.copyPrompt).toContain(session.sessionId);
    expect(ui2.copyPrompt).toContain('revision: 2');
  });

  it('4. 重新打开会话继续提交: reopening existing session attaches a new waiter and delivers rev 2 cleanly', async () => {
    const session = store.openSession({ demo: true });
    store.submit({
      sessionId: session.sessionId,
      imageVersion: session.imageVersion,
      revision: 1,
      annotations: [{ id: 'r1', x: 0.25, y: 0.5, text: '首轮提交' }],
    });

    const reopened = store.openSession({ sessionId: session.sessionId });
    expect(reopened.latestRevision).toBe(1);

    const url = await fallback.createSessionUrl(reopened.sessionId, true);
    const waiterPromise = fallback.waitForSubmission(reopened.sessionId, 5_000);

    const res = await postSubmit(url, {
      imageVersion: reopened.imageVersion,
      revision: 2,
      annotations: [{ id: 'r2', x: 0.75, y: 0.5, text: '重开会话后的第二轮提交' }],
    });

    const delivered = await waiterPromise;
    expect(res.status).toBe(200);
    expect(res.data.deliveredToWaiter).toBe(true);
    expect(res.data.revision).toBe(2);
    expect(delivered?.revision).toBe(2);
    expect(store.getSubmission(session.sessionId, 1).summaryText).toContain('首轮提交');
    expect(store.getSubmission(session.sessionId, 2).summaryText).toContain('重开会话后的第二轮提交');
  });

  it('5. 重复提交与断线恢复: aborted waiter does not falsely report delivery; duplicate submit & restart recovery work', async () => {
    const session = store.openSession({ demo: true });
    const url = await fallback.createSessionUrl(session.sessionId, true);

    // Simulate MCP client disconnecting / aborting the waiting mic_open call
    const abortController = new AbortController();
    const abortedWaiterPromise = fallback.waitForSubmission(
      session.sessionId,
      5_000,
      abortController.signal
    );
    expect(fallback.hasActiveWaiter(session.sessionId)).toBe(true);
    abortController.abort();

    const abortedResult = await abortedWaiterPromise;
    expect(abortedResult).toBeNull();
    expect(fallback.hasActiveWaiter(session.sessionId)).toBe(false);

    const payload = {
      imageVersion: session.imageVersion,
      revision: 1,
      annotations: [{ id: 'd1', x: 0.5, y: 0.5, text: '断线期间提交的批注' }],
    };

    // Submit after disconnect -> must save locally and require manual prompt
    const first = await postSubmit(url, payload);
    expect(first.status).toBe(200);
    expect(first.data.savedLocally).toBe(true);
    expect(first.data.deliveredToWaiter).toBe(false);
    expect(first.data.needsManualPrompt).toBe(true);
    expect(first.data.deduplicated).toBe(false);

    // Duplicate retry of the exact same revision/payload -> deduplicated & still needsManualPrompt=true
    const dup = await postSubmit(url, payload);
    expect(dup.status).toBe(200);
    expect(dup.data.deduplicated).toBe(true);
    expect(dup.data.deliveredToWaiter).toBe(false);
    expect(dup.data.needsManualPrompt).toBe(true);
    expect(resolveFallbackSubmitFeedback(dup.data).copyPrompt).toContain(session.sessionId);
    expect(resolveFallbackSubmitFeedback(dup.data).copyPrompt).toContain('revision: 1');

    // Simulate server restart / reconnect reading persisted submission from disk
    const recoveredStore = new MicSessionStore(tmpDataDir);
    const recovered = recoveredStore.getSubmission(session.sessionId, 1);
    expect(recovered.submissionId).toBe(first.data.submissionId);
    expect(recovered.summaryText).toContain('断线期间提交的批注');
  });
});
