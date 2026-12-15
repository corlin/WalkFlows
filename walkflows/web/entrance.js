"use strict";

function entranceCrossings(frames, line, fps, deadband) {
  const [a, b] = line;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  if (!(length > 0 && fps > 0 && deadband > 0)) return [];
  const events = [];
  let previousFrame = -2, previous = new Map();
  const frameNumbers = Array.from(frames.keys()).sort((a, b) => a - b);
  for (const frame of frameNumbers) {
    if (frame !== previousFrame + 1) previous.clear();
    const current = new Map();
    const observations = new Map();
    for (const row of frames.get(frame)) {
      if (row.local_id) observations.set(row.local_id, observations.has(row.local_id) ? null : row);
    }
    for (const [id, row] of observations) {
      if (!row || row.foot_x === "" || row.foot_y === "") continue;
      const x = Number(row.foot_x), y = Number(row.foot_y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const distance = (dx * (y - a[1]) - dy * (x - a[0])) / length;
      const side = Math.abs(distance) >= deadband ? Math.sign(distance) : 0;
      const state = previous.get(id) || {confirmed: 0, lastSide: 0, crossing: null};
      if (state.point) {
        const p = state.point;
        const direction = distance > 0 && p.distance <= 0 ? 1 :
          distance < 0 && p.distance >= 0 ? -1 : 0;
        if (direction) {
          const t = p.distance / (p.distance - distance);
          const u = ((p.x + t * (x - p.x) - a[0]) * dx +
                     (p.y + t * (y - p.y) - a[1]) * dy) / (length * length);
          state.crossing = u > 0 && u < 1 ? {id, direction, frame, time: (frame - 1 + t) / fps} : null;
        }
      }
      if (side && side === state.lastSide && side !== state.confirmed) {
        if (state.confirmed && state.crossing?.direction === side) events.push(state.crossing);
        state.confirmed = side;
        state.crossing = null;
      } else if (side && side === state.confirmed) {
        state.crossing = null;
      }
      state.lastSide = side;
      state.point = {x, y, distance};
      current.set(id, state);
    }
    previous = current;
    previousFrame = frame;
  }
  return events.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
}

function entranceSections(card, draw, seek, pause) {
  const panel = document.createElement("details");
  panel.className = "entrance-review";
  const summary = document.createElement("summary");
  summary.textContent = "门口进出复核";
  const controls = document.createElement("div");
  controls.className = "entrance-controls";
  const start = document.createElement("button"), flip = document.createElement("button"),
    cancel = document.createElement("button"), clear = document.createElement("button");
  start.textContent = "画入口线";
  flip.textContent = "反转进入方向";
  cancel.textContent = "取消绘制";
  clear.textContent = "清除";
  controls.append(start, flip, cancel, clear);
  const result = document.createElement("p");
  result.className = "entrance-result";
  result.setAttribute("role", "status");
  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent = "按全段录像统计候选过线次数。点击候选回看画面，盲区和断轨可能漏计。";
  const list = document.createElement("ol");
  list.className = "entrance-events";
  list.setAttribute("aria-label", "候选过线时刻");
  const more = document.createElement("button");
  more.textContent = "加载更多候选时刻";
  panel.append(summary, controls, result, hint, list, more);

  const {canvas, camera, frames, video} = card;
  let line = null, draft = null, events = [], shown = 0;

  function showMore() {
    for (const event of events.slice(shown, shown + 40)) {
      const item = document.createElement("li"), button = document.createElement("button");
      button.type = "button";
      button.textContent = (event.direction === 1 ? "进入" : "离开") + " · " +
        event.time.toFixed(2) + " 秒 · 本镜 #" + event.id;
      button.onclick = () => seek(card, event.frame / camera.fps);
      item.append(button);
      list.append(item);
    }
    shown = list.children.length;
    more.hidden = shown >= events.length;
  }

  function refresh(message = "") {
    card.entranceLine = draft || line;
    canvas.classList.toggle("entrance-drawing", draft !== null);
    start.disabled = draft !== null || frames.size === 0;
    flip.disabled = clear.disabled = !line || draft !== null;
    cancel.hidden = draft === null;
    list.replaceChildren();
    shown = 0;
    events = line ? entranceCrossings(frames, line, camera.fps, Math.max(3, camera.height * 0.005)) : [];
    const entries = events.filter(event => event.direction === 1).length;
    const hasObservations = frames.size > 0;
    result.textContent = message || (!hasObservations
      ? "此路没有检测观察，无法估算过线次数。"
      : line
      ? (events.length ? "全段候选 · 进入 " + entries + " 次 · 离开 " + (events.length - entries) + " 次" : "本段没有可确认方向的过线候选。")
      : "选择能看清脚下的入口机位，点击门口两端。");
    showMore();
    draw(card);
  }
  start.onclick = () => {
    if (card.playbackFailed || video.readyState < 1) {
      result.textContent = "画面尚不可用，请等视频加载后再试。";
      return;
    }
    pause();
    draft = [];
    refresh("在画面上点击入口线的第一个端点。");
    canvas.scrollIntoView({block: "nearest"});
  };
  cancel.onclick = () => { draft = null; refresh(); };
  clear.onclick = () => { line = null; refresh(); };
  flip.onclick = () => { line = [line[1], line[0]]; refresh(); };
  more.onclick = showMore;
  panel.ontoggle = () => { if (!panel.open && draft) cancel.click(); };

  canvas.addEventListener("click", event => {
    if (!draft || card.playbackFailed || video.readyState < 1) return;
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(canvas.clientWidth / camera.width, canvas.clientHeight / camera.height);
    if (!(scale > 0)) return;
    const x = (event.clientX - rect.left - (canvas.clientWidth - camera.width * scale) / 2) / scale;
    const y = (event.clientY - rect.top - (canvas.clientHeight - camera.height * scale) / 2) / scale;
    if (x < 0 || y < 0 || x >= camera.width || y >= camera.height) return;
    const roi = camera.analysis_roi;
    if (roi && (x < roi[0] || y < roi[1] || x >= roi[0] + roi[2] || y >= roi[1] + roi[3])) {
      result.textContent = "这个点在处理范围外，请选择有检测结果的画面区域。";
      return;
    }
    if (!draft.length) {
      draft.push([x, y]);
      refresh("点击另一个端点。箭头指向进入方向，可在画线后反转。");
      return;
    }
    if (Math.hypot(x - draft[0][0], y - draft[0][1]) * scale < 12) {
      result.textContent = "两点太近，请点击入口另一侧。";
      return;
    }
    line = [draft[0], [x, y]];
    draft = null;
    refresh();
  });
  refresh();
  return panel;
}

if (typeof module !== "undefined") module.exports = {entranceCrossings};
