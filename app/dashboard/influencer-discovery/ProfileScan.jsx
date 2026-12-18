"use client";
import React from "react";
import { UserRound, Check, ScanFace } from "lucide-react";

// Pass the actual number of completed checks from your search job.
export default function ProfileScan({
  checked = 0,
  total = 0,
  label = "Finding creators",
}) {
  const n = Math.max(0, Math.min(checked, total)),
    p = total > 0 ? (100 * n) / total : 0,
    done = total > 0 && n === total;
  return (
    <div
      className="in-loader"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total || 100}
      aria-valuenow={total ? n : undefined}
    >
      <style>{css}</style>
      <div className="il-content" aria-hidden="true">
        <div className="il-stack">
          {[-1, 1, 0].map((i) => (
            <div className="il-card" key={i} style={{ "--side": i }}>
              <div>
                <UserRound size={22} />
              </div>
              <i />
              <i />
              {!i && (
                <b>{done ? <Check size={15} /> : <ScanFace size={16} />}</b>
              )}
            </div>
          ))}
          <div className="il-scan" />
        </div>
        <div className="il-title">
          {done ? "Check complete" : label}
        </div>
        <div className="il-caption">
          {total > 0 ? (
            <>
              <strong>{n}</strong> of {total} checked
            </>
          ) : (
            "Preparing search…"
          )}
        </div>
        <div className="il-track">
          <div style={{ width: p + "%" }} />
        </div>
      </div>
    </div>
  );
}
const css = `
.in-loader .il-card svg{width:22px;height:22px}.in-loader .il-card b svg{width:16px;height:16px}
.in-loader{display:grid;place-items:center;flex:1;min-height:310px;width:100%;font:14px/1.5 system-ui,sans-serif;text-align:center;color:#16392a;font-variant-numeric:tabular-nums}
.in-loader *{box-sizing:border-box}
.il-content{display:flex;align-items:center;flex-direction:column;padding:22px 0}
.il-title{font-size:19px;font-weight:650;letter-spacing:-.6px;margin-top:22px}
.il-caption{color:#65786d;margin-top:5px;font-size:14px}
.il-caption strong{color:#0f6b3e;font-weight:650;display:inline;font-size:inherit}
.il-track{width:228px;height:5px;border-radius:6px;background:#dceae2;margin-top:19px;overflow:hidden}
.il-track div{height:100%;background:linear-gradient(90deg,#0f6b3e,#29af77);border-radius:6px;transition:width .3s}
.il-stack{height:130px;width:196px;position:relative;display:grid;place-items:center}
.il-card{position:absolute;width:88px;height:110px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:9px;border-radius:15px;border:1px solid #d1e4d9;background:white;box-shadow:0 7px 17px #16583212;transform:translate(calc(var(--side)*45px),8px) rotate(calc(var(--side)*13deg));animation:il-fan 2.8s ease-in-out infinite}
.il-card:nth-child(3){animation:none;transform:translateY(-4px)}
.il-card div,.il-card b{display:grid;place-items:center;border-radius:50%;width:39px;height:39px;background:#dbf5e7;color:#107048}
.il-card:first-child div{background:#ffead8;color:#ad6644}.il-card:nth-child(2) div{background:#e8e3fa;color:#7460a0}
.il-card i{background:#d0e1d8;border-radius:5px;height:5px;width:52px}.il-card i+i{width:32px;background:#e7efea}
.il-card b{position:absolute;right:-9px;bottom:-6px;background:#0f6b3e;color:white;width:30px;height:30px;border:3px solid white}
.il-scan{position:absolute;top:6px;left:18px;right:18px;height:2px;background:linear-gradient(90deg,transparent,#25b875 20%,#25b875 80%,transparent);box-shadow:0 0 10px #38c98575;animation:il-scan 1.65s ease-in-out infinite alternate}
@keyframes il-fan{50%{transform:translate(calc(var(--side)*55px),11px) rotate(calc(var(--side)*19deg))}}
@keyframes il-scan{to{transform:translateY(108px)}}
@media(prefers-reduced-motion:reduce){.in-loader *{animation:none!important;transition:none!important}}
`;
