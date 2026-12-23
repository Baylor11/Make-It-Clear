export const introStyles = `
:host{all:initial;position:fixed;inset:0;display:block;z-index:2147483600;color-scheme:light;isolation:isolate;contain:strict;background:transparent;overflow:hidden;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",Arial,sans-serif;font-synthesis:none;line-height:1.35;color:#142139;-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility;user-select:none;-webkit-user-select:none}
*{box-sizing:border-box}
button{color:inherit;appearance:none;background:none;border:0;margin:0;padding:0;cursor:pointer;font:inherit;touch-action:manipulation}
button:focus-visible{outline:3px solid #649aff;outline-offset:3px}
svg{display:block;overflow:visible}
#all,#back,#white,#sky,#deck{position:absolute;inset:0;overflow:hidden}
#back{background:#f8fafc;pointer-events:none}
#sky{inset:-5%;background:
radial-gradient(ellipse at 29% 56%,#c2dcff 0,transparent 46%),
radial-gradient(ellipse at 74% 77%,#d1ceff 0,transparent 41%),
radial-gradient(ellipse at 62% 19%,#deeaff 0,transparent 43%),
linear-gradient(123deg,#f9fbff 12%,#f2f7ff 47%,#fbfaff);will-change:transform}
.flow{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
#white{pointer-events:none;background:white;z-index:22}
#titlebar{position:absolute;top:0;left:0;right:0;height:68px;display:flex;align-items:center;justify-content:space-between;padding:0 clamp(16px,2.4vw,48px);z-index:15;pointer-events:none}
.lock{display:flex;gap:11px;align-items:center;white-space:nowrap;letter-spacing:-.7px;font:700 19px/1.1 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;letter-spacing:-.72px;color:#0f1b33}
.logo{width:29px;height:29px;background:#1f61fa;border-radius:8px;display:grid;place-items:center;box-shadow:0 3px 7px #1f63f91a,inset 0 1px 2px #fff4}
.logo:before{content:'';display:block;width:11px;height:11px;border:2px solid #91c6ff;background:white;border-radius:50%}
#skip{display:flex;align-items:center;justify-content:center;gap:8px;padding:8px 14px;font-size:13px;font-weight:500;line-height:18px;border:1px solid #6378a42e;color:#516079;border-radius:23px;background:#ffffffa1;pointer-events:auto}
#skip:hover{background:#fff;color:#2459d3;border-color:#95b9fe}
#stage{position:absolute;transform-origin:50% 50%;will-change:transform;pointer-events:none}
#panel,#glass{position:absolute;inset:0}
#glass{background:linear-gradient(154deg,#fff 5%,#fdfdff 55%,#f7f9ff);border-radius:34px;box-shadow:0 28px 76px -24px #41629936,0 8px 26px -15px #5477a448,inset 0 0 0 1px #fff;outline:1px solid #688aca1a}
#head{position:absolute;display:flex;justify-content:space-between;align-items:center;top:26px;left:36px;right:36px}
#head .ai{display:flex;align-items:center;gap:9px;font-size:17px;font-weight:650;letter-spacing:-.25px}
.pill{display:flex;align-items:center;gap:7px;line-height:23px;padding:2px 11px;border-radius:40px;background:#edf3ff;color:#5071ae;font-size:12px;letter-spacing:.04em;font-weight:500}
.pill:before{content:'';width:5px;height:5px;background:#6596ff;border-radius:8px}
#hello{position:absolute;width:100%;display:flex;flex-direction:column;align-items:center;justify-content:center}
#bloom{width:182px;height:182px;display:block}
#question{font-size:35px;font-weight:650;text-align:center;margin-top:12px;letter-spacing:-1.35px;padding-left:.52em;white-space:nowrap;color:#111f39}
#compose{position:absolute;background:#fff;border:1.5px solid #ccdaf4;box-shadow:0 7px 22px -6px #6091d929,inset 0 0 0 1px #ffffffc7;transform-origin:center}
#ask,#attachment,#status,#response,#speech,#bar,#cue,#pointer,#dropIcon,#ripple,#tagline,#rowPrompt{position:absolute}
#bar{display:flex;align-items:center;justify-content:space-between;height:78px}
#plus,#send{position:relative;width:48px;height:48px;display:grid;place-items:center;border-radius:50%;pointer-events:auto;flex-shrink:0}
#plus{color:#2a3950;background:#f2f5fa}
#plus:hover{color:#1761eb}
#send{background:linear-gradient(145deg,#4f8dff,#1355f6 76%);color:white;box-shadow:0 4px 11px #2865ed31,inset 0 1px 1px #ffffff60}
#hint{position:absolute;left:68px;right:65px;font-size:17px;white-space:nowrap;overflow:hidden;color:#8694ac;font-weight:400;text-overflow:ellipsis}
#cue{display:flex;align-items:center;gap:9px;justify-content:center;left:24px;bottom:140px;padding:8px 13px;border-radius:11px;font-size:14px;letter-spacing:.02em;box-shadow:0 4px 12px #2038621a;background:#192944;color:#fff;transform-origin:26px 100%}
#cue:after{content:'';position:absolute;left:21px;bottom:-4px;width:9px;height:9px;transform:rotate(45deg);background:#192944}
#attachment{overflow:hidden;isolation:isolate;border-radius:17px;box-shadow:inset 0 0 0 1px #173a7510;background:#dde6f1;will-change:transform,opacity}
#attachment img{display:block;position:absolute;inset:0;width:100%;height:100%;object-fit:fill;user-select:none}
#annotation,#shine{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
#shine{background:linear-gradient(106deg,transparent 42%,#fff0 44%,#ffffff57 50%,transparent 56%);mix-blend-mode:screen}
#rowPrompt,#speech{display:flex;align-items:center;gap:11px;font-size:19px;font-weight:550;white-space:nowrap;line-height:1.35;letter-spacing:-.2px}
#rowPrompt{height:42px}
.chip{display:inline-grid;place-items:center;border-radius:50%;width:24px;height:24px;color:white;background:#2164fb;font:600 15px/1 Arial;flex-shrink:0}
.swatch{width:15px;height:15px;background:#ff714a;border-radius:5px;display:inline-block;vertical-align:-1px;margin:0 5px}
#speech{height:48px;padding:0 18px;font-size:17px;background:#eaf1ff;color:#15396e;border-radius:18px 18px 5px 18px;transform-origin:right center}
#status{display:flex;align-items:center;height:45px;padding-left:34px;font-size:18px;letter-spacing:-.25px;white-space:nowrap;color:#1b2b47}
#status>svg{position:absolute;left:0}
#response,#dots,#understood{position:absolute;left:36px;display:flex;align-items:center;height:40px;line-height:40px}
#dots{gap:6px}
#dots i{display:block;width:7px;height:7px;border-radius:50%;background:#437cff}
#response b{color:#1454dd;font-weight:600}
#ripple{border-radius:100%;width:92px;height:92px;border:2px solid #3b76fc;background:#4285ff1a}
#pointer{z-index:6;transform-origin:0 0;filter:drop-shadow(0 3px 4px #101e473f);will-change:transform}
#tagline{text-align:center;width:100%;z-index:5;pointer-events:none;color:#101e3b}
#word{display:flex;justify-content:center;font:700 clamp(38px,4.2vw,68px)/1.15 -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif;letter-spacing:-.059em;gap:.22em}
#sentence{margin-top:11px;font-size:clamp(16px,1.42vw,23px);font-weight:500;letter-spacing:.18em;color:#485b7b}
#dropIcon{display:grid;place-items:center;transform-origin:center}
#dropIcon svg{grid-area:1/1}
#dropIcon{border-radius:50%;color:#215ff3;background:#f1f5f9}
#stage.small #head{left:22px;right:22px;top:22px}
#stage.small #head .ai{font-size:15px}
#stage.small #question{font-size:27px}
#stage.small #bloom{width:150px;height:150px}
#stage.small #plus,#stage.small #send{width:42px;height:42px}
#stage.small #hint{left:54px;font-size:14px;right:48px}
#stage.small #rowPrompt,#stage.small #speech{font-size:15px;gap:6px}
#stage.small #speech{padding:0 11px;height:39px}
#stage.small #status{font-size:15px;padding-left:29px}
#stage.small .chip{width:20px;height:20px;font-size:13px}
#stage.small #response,#stage.small #understood,#stage.small #dots{left:29px}
#stage.small #glass{border-radius:24px}
@media (max-width:560px){#titlebar{height:61px}.lock{font-size:17px;gap:8px}.logo{width:25px;height:25px}#skip{font-size:12px;padding:6px 10px}}
`;
