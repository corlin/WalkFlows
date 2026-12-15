"use strict";

const HEAT_COLUMNS = 16;
const HEAT_ROWS = 12;

function cameraHeatmap(frames, camera, start, end) {
  const {fps, width, height} = camera;
  const bounds = camera.analysis_roi || [0, 0, width, height];
  const [left, top, w, h] = bounds;
  const edge = time => Math.max(0, Math.min(camera.frames, Math.ceil(time * fps - 1e-8)));
  const first = edge(start), last = edge(end);
  const cells = Array.from({length: HEAT_COLUMNS * HEAT_ROWS}, () => ({count: 0, frame: null}));
  let observations = 0, excluded = 0;
  for (const [frame, rows] of frames) {
    if (frame < first || frame >= last) continue;
    const ids = new Map();
    for (const row of rows) {
      if (row.local_id) ids.set(row.local_id, (ids.get(row.local_id) || 0) + 1);
    }
    for (const row of rows) {
      const x = Number(row.foot_x), y = Number(row.foot_y);
      if (typeof row.foot_x !== "string" || !row.foot_x.trim() ||
          typeof row.foot_y !== "string" || !row.foot_y.trim() ||
          !(x >= left && x < left + w && y >= top && y < top + h) ||
          (row.local_id && ids.get(row.local_id) !== 1)) {
        excluded++;
        continue;
      }
      const column = Math.min(HEAT_COLUMNS - 1, Math.floor((x - left) / w * HEAT_COLUMNS));
      const rowIndex = Math.min(HEAT_ROWS - 1, Math.floor((y - top) / h * HEAT_ROWS));
      const cell = cells[rowIndex * HEAT_COLUMNS + column];
      cell.count++;
      if (cell.frame === null || frame < cell.frame) cell.frame = frame;
      observations++;
    }
  }
  return {bounds, cells, observations, excluded, frameCount: Math.max(0, last - first)};
}

function setupCameraHeatmap(cards, seek) {
  const byId = new Map(cards.map(card => [card.camera.id, card]));
  const select = document.getElementById("heat-camera");
  const form = document.getElementById("heat-controls");
  const start = document.getElementById("heat-start");
  const end = document.getElementById("heat-end");
  const status = document.getElementById("heat-status");
  const canvas = document.getElementById("heat-camera-canvas");
  const context = canvas.getContext("2d");
  const links = document.getElementById("heat-links");
  const backdrop = document.getElementById("heat-backdrop");
  let card, heat, selectedCell = null;

  function draw() {
    if (!card || !heat) return;
    const [left, top, width, height] = heat.bounds;
    context.fillStyle = "#17232d";
    context.fillRect(0, 0, canvas.width, canvas.height);
    const hasFrame = !card.playbackFailed && card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    backdrop.textContent = hasFrame ? "" : card.playbackFailed ? "此路视频无法播放，仍可查看已保存的活动观察。" : "正在加载视频底图。";
    if (hasFrame) {
      context.drawImage(card.video, left, top, width, height, 0, 0, canvas.width, canvas.height);
    }
    const w = canvas.width / HEAT_COLUMNS, h = canvas.height / HEAT_ROWS;
    for (const [i, cell] of heat.cells.entries()) {
      if (!cell.count) continue;
      const rate = Math.min(1, cell.count / heat.frameCount);
      const strength = Math.sqrt(rate);
      const green = Math.round(217 - 175 * strength);
      context.fillStyle = "rgba(255," + green + ",22," + (.22 + .57 * strength) + ")";
      context.fillRect(i % HEAT_COLUMNS * w, Math.floor(i / HEAT_COLUMNS) * h, w, h);
    }
    if (selectedCell !== null) {
      const x = selectedCell % HEAT_COLUMNS * w, y = Math.floor(selectedCell / HEAT_COLUMNS) * h;
      context.strokeStyle = "#fff";
      context.lineWidth = 2;
      context.strokeRect(x + 1, y + 1, w - 2, h - 2);
    }
  }

  function reviewCell(index) {
    const cell = heat?.cells[index];
    if (!cell?.count) return;
    selectedCell = index;
    draw();
    seek(card, cell.frame / card.camera.fps);
  }

  function applyWindow() {
    const from = start.valueAsNumber, to = end.valueAsNumber;
    const duration = card.camera.duration_seconds;
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to > duration || to <= from) {
      status.textContent = "请输入有效时段，范围为 0–" + duration.toFixed(3) + " 秒。";
      return;
    }
    const next = cameraHeatmap(card.frames, card.camera, from, to);
    if (!next.frameCount) {
      status.textContent = "该时段未包含有效视频帧，请扩大范围。";
      return;
    }
    heat = next;
    selectedCell = null;
    const [,,width,height] = heat.bounds;
    canvas.width = Math.min(width, 800);
    canvas.height = Math.max(1, Math.round(canvas.width * height / width));
    const interval = from.toFixed(2) + "–" + to.toFixed(2) + " 秒";
    status.textContent = interval + " · " + heat.frameCount + " 帧 · " +
      (heat.observations ? heat.observations + " 条有效活动观察" : "无有效活动观察，无法据此判断该区域是否有人") +
      (heat.excluded ? " · 已略过 " + heat.excluded + " 条无效或冲突观察" : "");
    links.replaceChildren();
    const peaks = heat.cells.map((cell,index) => ({...cell,index}))
      .filter(cell => cell.count).sort((a,b) => b.count - a.count || a.index - b.index).slice(0,3);
    for (const peak of peaks) {
      const button = document.createElement("button");
      button.type = "button";
      const seconds = (peak.frame / card.camera.fps).toFixed(2);
      const rate = (100 * peak.count / heat.frameCount).toFixed(1);
      button.textContent = "热区 " + (peak.index % HEAT_COLUMNS + 1) + "列 " +
        (Math.floor(peak.index / HEAT_COLUMNS) + 1) + "行 · " + rate + " 条/百帧 · 回看 " + seconds + " 秒";
      button.onclick = () => reviewCell(peak.index);
      links.append(button);
    }
    draw();
  }

  function selectCamera() {
    card = byId.get(select.value);
    start.value = "0";
    end.value = String(card.camera.duration_seconds);
    applyWindow();
    const {video} = card;
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA && !card.playbackFailed) {
      // A paused seek requests a frame even when the video only preloaded metadata.
      if (video.readyState >= HTMLMediaElement.HAVE_METADATA) video.currentTime = video.currentTime;
      else video.addEventListener("loadedmetadata", () => {
        if (card.video === video) video.currentTime = video.currentTime;
      }, {once: true});
    }
  }

  for (const entry of cards) {
    const option = document.createElement("option");
    option.value = entry.camera.id;
    option.textContent = entry.camera.id;
    select.append(option);
    for (const event of ["loadeddata", "seeked", "timeupdate", "error"]) {
      entry.video.addEventListener(event, () => { if (card === entry) draw(); });
    }
  }
  form.addEventListener("submit", event => {event.preventDefault(); applyWindow();});
  select.addEventListener("change", selectCamera);
  canvas.addEventListener("click", event => {
    const rect = canvas.getBoundingClientRect();
    const column = Math.floor((event.clientX - rect.left) * HEAT_COLUMNS / rect.width);
    const row = Math.floor((event.clientY - rect.top) * HEAT_ROWS / rect.height);
    if (column >= 0 && column < HEAT_COLUMNS && row >= 0 && row < HEAT_ROWS) {
      reviewCell(row * HEAT_COLUMNS + column);
    }
  });

  // Lead with a camera with useful observations; all cameras remain selectable.
  select.value = cards.reduce((best, entry) =>
    entry.camera.observations > best.camera.observations ? entry : best).camera.id;
  selectCamera();
  document.getElementById("heat-fieldset").disabled = false;
}
if (typeof module !== "undefined") module.exports = {cameraHeatmap};
