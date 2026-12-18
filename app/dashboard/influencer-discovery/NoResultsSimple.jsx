"use client";
import React from "react";
import {
  Search,
  SlidersHorizontal,
  Check,
  Undo2,
  UserRound,
} from "lucide-react";

// Pass the last submitted keyword as query. Only the parent form should run a search.
export default function NoResultsSimple({
  query = "",
  onEditSearch,
  onClearFilters,
  hasChanges = false,
  onUndo,
}) {
  const q = query.trim();
  const title = q ? "No creators found for “" + q + "”" : "No creators found";
  const edit = (
    <button type="button" className="green" onClick={onEditSearch}>
      <SlidersHorizontal />
      Edit search
    </button>
  );
  const reset = (
    <button type="button" onClick={onClearFilters}>
      Clear filters
    </button>
  );
  const status = hasChanges && (
    <div role="status" className="instroom-empty-status">
      <Check />
      Changes ready. Press Search to see results.
      <button type="button" onClick={onUndo}>
        <Undo2 />
        Undo
      </button>
    </div>
  );
  return (
    <div className="instroom-empty instroom-empty1">
      <style>{css}</style>{" "}
      <div className="instroom-empty-art" aria-hidden="true">
        {[-1, 1, 0].map((i) => (
          <div key={i} style={{ "--side": i }}>
            <UserRound />
            <i />
            <i />
          </div>
        ))}
        <Search />
      </div>
      <h2>{title}</h2>
      <p>Try a broader keyword or remove a filter to include more creators.</p>
      <div className="instroom-empty-buttons">
        {edit}
        {reset}
      </div>
      {status}
    </div>
  );
}
const css = `
.instroom-empty{color:#162b23;text-align:center;display:flex;align-items:center;justify-content:center;flex-direction:column;min-height:390px;padding:40px 22px;font:14px/1.55 system-ui}
.instroom-empty *{box-sizing:border-box}.instroom-empty h2{font-size:clamp(21px,2vw,26px);letter-spacing:-.8px;line-height:1.25;margin:0;overflow-wrap:anywhere;max-width:100%}
.instroom-empty p{margin:11px auto 23px;max-width:415px;color:#64766d}
.instroom-empty button{display:flex;align-items:center;justify-content:center;gap:8px;border:1px solid #dce6e0;border-radius:9px;font:550 13px system-ui;padding:11px 17px;cursor:pointer;background:white;color:#244235}
.instroom-empty svg{width:17px;height:17px;flex:none}.instroom-empty button:hover,.instroom-empty button[aria-pressed=true]{border-color:#77b494;color:#0f6b3e;background:#edf9f2}
.instroom-empty .green{background:#0f6b3e;color:white;border-color:#0f6b3e}.instroom-empty .green:hover{background:#095531;color:white}
.instroom-empty-buttons,.instroom-empty-status{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:center}
.instroom-empty-status{margin-top:22px;font-size:13px;color:#0f6b3e}.instroom-empty-status button{border:0;padding:6px;background:transparent;color:#0f6b3e}
.instroom-empty1{min-height:clamp(425px,55vh,650px)}
.instroom-empty-art{width:228px;height:142px;display:grid;place-items:center;position:relative;margin-bottom:18px;background:radial-gradient(ellipse,#d2f2df,transparent 70%)}
.instroom-empty-art>div{position:absolute;width:78px;height:98px;border-radius:14px;background:white;border:1px solid #d6e6dd;box-shadow:0 7px 15px #113d2510;display:grid;justify-items:center;align-content:center;gap:8px;transform:translate(calc(var(--side)*47px),4px) rotate(calc(var(--side)*16deg))}
.instroom-empty-art>div:nth-child(3){transform:translateY(-7px)}
.instroom-empty-art>div svg{background:#daf3e4;color:#0f6b3e;width:35px;height:35px;padding:8px;border-radius:100%}.instroom-empty-art>div:first-child svg{background:#faeadc;color:#bc7541}.instroom-empty-art>div:nth-child(2) svg{background:#e8e4fa;color:#7362ac}
.instroom-empty-art i{width:43px;height:5px;border-radius:6px;background:#d7e7de}.instroom-empty-art i+i{width:26px}
.instroom-empty-art>svg{position:absolute;bottom:9px;right:40px;width:59px;height:59px;stroke:#0f6b3e;fill:#ebfff4dd;stroke-width:2.3;filter:drop-shadow(0 3px 2px #13472915)}
@media(max-width:720px){.instroom-empty{padding-inline:12px}.instroom-empty button{padding:10px 12px}}
`;
