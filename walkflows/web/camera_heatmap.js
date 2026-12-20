"use strict";

const HEAT_COLUMNS = 16;
const HEAT_ROWS = 12;
const LOWER_EDGE_PIXELS = 2;

function heatFrameEdge(camera, time) {
  return Math.max(0, Math.min(camera.frames, Math.ceil(time * camera.fps - 1e-8)));
}

function cameraHeatWindows(camera, from, to, compareFrom = null) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to > camera.duration_seconds || to <= from) {
    throw Error("请输入有效时段，范围为 0–" + camera.duration_seconds.toFixed(3) + " 秒。");
  }
  const first = heatFrameEdge(camera, from);
  const last = heatFrameEdge(camera, to);
  if (last <= first) throw Error("该时段未包含视频帧，请扩大范围。");
  const windows = [[first, last]];
  if (compareFrom !== null) {
    if (!Number.isFinite(compareFrom) || compareFrom < to) {
      throw Error("对比时段须从时段 A 结束后开始。");
    }
    const compareFirst = heatFrameEdge(camera, compareFrom);
    const compareLast = compareFirst + last - first;
    if (compareLast > camera.frames) {
      throw Error("对比时段会超出录像末尾，请提前开始或缩短时段 A。");
    }
    windows.push([compareFirst, compareLast]);
  }
  return windows;
}

function cameraHeatmap(frames, camera, start, end, omitLowerEdge = false) {
  return heatmapForFrames(frames, camera, heatFrameEdge(camera, start), heatFrameEdge(camera, end), omitLowerEdge);
}

function hasLowerEdgeFoot(row, footY, edge) {
  const box = [row.left, row.top, row.right, row.bottom];
  if (box.some(value => typeof value !== "string" || !value.trim())) return false;
  const [left, top, right, bottom] = box.map(Number);
  return [left, top, right, bottom].every(Number.isFinite) && left < right && top < bottom &&
    bottom <= edge && edge - bottom <= LOWER_EDGE_PIXELS &&
    edge - footY <= LOWER_EDGE_PIXELS && Math.abs(footY - bottom) < .25;
}

function heatmapForFrames(frames, camera, first, last, omitLowerEdge = false) {
  const bounds = camera.analysis_roi || [0, 0, camera.width, camera.height];
  const [left, top, w, h] = bounds;
  const cells = Array.from({length: HEAT_COLUMNS * HEAT_ROWS}, () => ({count: 0, frame: null, foot: null}));
  const lowerEdgeCells = Array(cells.length).fill(0);
  const evidenceAtEdge = new Set();
  const samples = cells.map(() => []);
  let observations = 0, excluded = 0, lowerEdge = 0;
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
      const index = rowIndex * HEAT_COLUMNS + column;
      const atEdge = hasLowerEdgeFoot(row, y, top + h);
      if (atEdge) {
        lowerEdge++;
        lowerEdgeCells[index]++;
        if (omitLowerEdge) continue;
      }
      const cell = cells[index];
      cell.count++;
      const moments = samples[index];
      if (!moments.length || moments[moments.length - 1].frame !== frame) {
        moments.push({frame, foot:[x,y], atEdge});
      }
      if (cell.frame === null || frame < cell.frame) {
        cell.frame = frame;
        cell.foot = [x, y];
        if (atEdge) evidenceAtEdge.add(index);
        else evidenceAtEdge.delete(index);
      }
      observations++;
    }
  }
  const evidenceSamples = samples.map(moments => {
    moments.sort((a,b) => a.frame - b.frame);
    if (moments.length < 2) return moments;
    const first = moments[0], last = moments[moments.length - 1];
    const gap = Math.max(1, Math.ceil(camera.fps));
    if (last.frame - first.frame < gap) return [first];
    const interior = moments.filter(m => m.frame - first.frame >= gap && last.frame - m.frame >= gap);
    if (!interior.length) return [first, last];
    const midpoint = (first.frame + last.frame) / 2;
    const middle = interior.reduce((best, m) =>
      Math.abs(m.frame - midpoint) < Math.abs(best.frame - midpoint) ? m : best);
    return [first, middle, last];
  });
  return {bounds, cells, evidenceSamples, observations, excluded, lowerEdge, lowerEdgeCells, evidenceAtEdge, omitLowerEdge, frameCount: Math.max(0, last - first)};
}

function largestHeatChanges(before, after) {
  const changes = before.cells.map((cell, index) => {
    const a = 100 * cell.count / before.frameCount;
    const b = 100 * after.cells[index].count / after.frameCount;
    return {index, a, b, delta: b - a};
  });
  return [
    ...changes.filter(change => change.delta > 0).sort((a, b) => b.delta - a.delta || a.index - b.index).slice(0, 2),
    ...changes.filter(change => change.delta < 0).sort((a, b) => a.delta - b.delta || a.index - b.index).slice(0, 2)
  ];
}

function heatCellLabel(index) {
  return "第 " + (index % HEAT_COLUMNS + 1) + " 列、第 " + (Math.floor(index / HEAT_COLUMNS) + 1) + " 行";
}

function setupCameraHeatmap(cards) {
  const byId = new Map(cards.map(card => [card.camera.id, card]));
  const $ = id => document.getElementById(id);
  const select = $("heat-camera"), form = $("heat-controls");
  const start = $("heat-start"), end = $("heat-end"), compare = $("heat-compare");
  const compareFrom = $("heat-compare-start"), omitLowerEdge = $("heat-omit-lower-edge");
  const panels = [
    {element: $("heat-primary-panel"), canvas: $("heat-camera-canvas"), status: $("heat-status"), links: $("heat-links")},
    {element: $("heat-compare-panel"), canvas: $("heat-compare-canvas"), status: $("heat-compare-status"), links: $("heat-compare-links")}
  ];
  const evidence = setupHeatEvidence();
  $("heat-camera-control").hidden = cards.length === 1;
  $("heat-single-camera").hidden = cards.length !== 1;
  $("heat-single-camera").textContent = "相机 " + cards[0].camera.id;
  let card, appliedRanges = [], appliedWindows = [], selectedCell = null, activePeriod = 0;
  const periodButtons = [$("heat-period-a"), $("heat-period-b")];

  function selectPeriod(index) {
    activePeriod = index;
    $("heat-views").dataset.activePeriod = String(index);
    periodButtons.forEach((button, period) => button.setAttribute("aria-pressed", String(period === index)));
  }

  periodButtons.forEach((button, index) => {
    button.addEventListener("click", () => {
      evidence.close();
      selectPeriod(index);
      updateGap();
      draw();
    });
  });

  function draw() {
    if (!card || !appliedWindows.length) return;
    const hasFrame = !card.playbackFailed && card.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    $("heat-backdrop").textContent = hasFrame ? "" : card.playbackFailed
      ? "此路视频无法播放，仍可查看已保存的活动观察。"
      : "正在加载视频底图。";
    appliedWindows.forEach((heat, i) => drawHeatPanel(panels[i].canvas, heat,
      hasFrame ? card.video : null, selectedCell));
  }

  function reviewCell(panelIndex, index, trigger) {
    const cell = appliedWindows[panelIndex]?.cells[index];
    if (!cell) return;
    if (selectedCell !== index) clearWatchForm();
    selectPeriod(panelIndex);
    selectedCell = index;
    updateWatch();
    draw();
    if (!cell.count) { evidence.close(); return; }
    evidence.show(card, appliedWindows[panelIndex].evidenceSamples[index], appliedWindows[panelIndex].bounds, index,
      appliedWindows.length === 2 ? "时段 " + (panelIndex === 0 ? "A" : "B") : "所选时段",
      trigger);
  }

  // Scope saved observations to this source, processing revision and grid geometry.
  function watchKey() {
    const c = card.camera;
    return "walkflows-watch-v1:" + JSON.stringify([c.id,c.video_revision,c.observations_revision,
      c.analysis_roi,c.width,c.height,c.fps,c.frames,HEAT_COLUMNS,HEAT_ROWS]);
  }

  function clearWatchForm() {
    for (const id of ["watch-list","watch-name","watch-note"]) $(id).value = "";
    $("watch-message").textContent = "";
  }

  function readWatches() {
    const list = JSON.parse(localStorage.getItem(watchKey()) || "[]");
    if (!Array.isArray(list)) throw Error("无法读取已存位置");
    return list;
  }

  function refreshWatchList() {
    const list = $("watch-list");
    list.replaceChildren(new Option("选择本录像的位置", ""));
    try {
      for (const item of readWatches()) list.add(new Option(item.name, item.name));
    } catch { $("watch-message").textContent = "此浏览器无法读取已存位置。"; }
  }

  function updateGap() {
    const heat = appliedWindows[activePeriod];
    const panel = $("heat-gap");
    panel.hidden = selectedCell === null || !heat || heat.cells[selectedCell].count > 0;
    if (panel.hidden) return;
    const excluded = heat.omitLowerEdge ? heat.lowerEdgeCells[selectedCell] : 0;
    const other = 1 - activePeriod;
    const otherCount = appliedWindows[other]?.cells[selectedCell].count || 0;
    const label = activePeriod ? "B" : "A";
    $("heat-gap-title").textContent = heatCellLabel(selectedCell) + " · 时段 " + label;
    const action = $("heat-gap-action");
    if (excluded) {
      $("heat-gap-note").textContent = "此格的 " + excluded + " 条脚点观测均被下缘筛选排除。可查看原片判断是否截断。";
      action.textContent = "计入下缘脚点并回看";
      action.onclick = () => {
        omitLowerEdge.checked = false;
        renderWindows();
        reviewCell(activePeriod, selectedCell, panels[activePeriod].element);
      };
    } else if (otherCount) {
      const otherLabel = other ? "B" : "A";
      $("heat-gap-note").textContent = "此时段无有效脚点。另一时段同格有 " + otherCount + " 条观测。";
      action.textContent = "看时段 " + otherLabel + " 原片";
      action.onclick = () => reviewCell(other, selectedCell, panels[other].element);
    } else {
      $("heat-gap-note").textContent = "此格在所选时段无有效脚点。单镜热格无法确认地面覆盖，遮挡和漏检也会留下空白。";
      action.textContent = "调整时间范围";
      action.onclick = () => {
        start.closest("details").open = true;
        start.focus();
      };
    }
  }

  function updateWatch() {
    updateGap();
    const active = selectedCell !== null;
    $("watch-actions").hidden = !active;
    $("watch-context").textContent = active ? heatCellLabel(selectedCell) + " · " +
      appliedWindows.map((heat,i) => {
        const count = heat.cells[selectedCell].count;
        return (i ? "B" : "A") + " " + heat.frameCount + " 帧，" +
          (count ? count + " 条脚点观测" : "当前条件下无脚点观测");
      }).join("；") : "点选一个热格，可比较同一位置并保存复盘。";
    if (active) {
      const counts = appliedWindows.map(heat => heat.cells[selectedCell].count);
      const delta = counts[1] - counts[0];
      const comparison = counts.length === 1 ? "当前查看单一时段。" : delta === 0
        ? "两个等长时段的脚点观测次数相同。"
        : "在同一热格和等长时段内，B 比 A " + (delta > 0 ? "多 " : "少 ") + Math.abs(delta) + " 条脚点观测。";
      $("watch-explanation").textContent = comparison + (counts.some(Boolean)
        ? " 同一人连续出现会被多次记录。可回看有观测的时段，核对停留、经过或遮挡。"
        : " 两个条件都会影响零观测的解释：该处是否可见，以及检测是否漏掉了人。");
    }
    for (const [i,id] of ["watch-a","watch-b"].entries()) {
      $(id).hidden = !appliedWindows[i];
      $(id).disabled = !active || !appliedWindows[i]?.cells[selectedCell]?.count;
      $(id).onclick = () => reviewCell(i, selectedCell, $(id));
    }
  }

  $("watch-save").onclick = () => {
    const name = $("watch-name").value.trim();
    if (!name) { $("watch-name").focus(); return; }
    try {
      const saved = readWatches();
      const previous = saved.findIndex(item => item.name === name);
      if (previous >= 0 && $("watch-list").value !== name &&
          !confirm("已有同名复盘，更新它的位置、时段和备注？")) return;
      const item = {name, note:$("watch-note").value, cell:selectedCell,
        ranges:appliedRanges, omit:omitLowerEdge.checked, period:activePeriod};
      if (previous >= 0) saved[previous] = item;
      else saved.push(item);
      localStorage.setItem(watchKey(), JSON.stringify(saved));
      refreshWatchList();
      $("watch-list").value = name;
      $("watch-message").textContent = "已保存本次热图实际显示的位置和时段。";
    } catch { $("watch-message").textContent = "保存失败，请检查浏览器存储。"; }
  };

  $("watch-list").onchange = () => {
    if (!$("watch-list").value) { clearWatchForm(); return; }
    try {
      const item = readWatches().find(entry => entry.name === $("watch-list").value);
      const {fps,frames} = card.camera;
      if (!item || !Number.isInteger(item.cell) || item.cell < 0 || item.cell >= HEAT_COLUMNS*HEAT_ROWS ||
          !Array.isArray(item.ranges) || ![1,2].includes(item.ranges.length) ||
          !item.ranges.every(r => Array.isArray(r) && r.length === 2 && r.every(Number.isInteger) &&
            r[0]>=0 && r[0]<r[1] && r[1]<=frames)) throw Error();
      const [a,b] = item.ranges;
      if (b && (b[0]<a[1] || b[1]-b[0]!==a[1]-a[0])) throw Error();
      start.value = a[0]/fps; end.value = a[1]/fps;
      compare.checked = Boolean(b);
      compareFrom.value = b ? b[0]/fps : "";
      setComparisonControls();
      omitLowerEdge.checked = item.omit === true;
      selectedCell = item.cell;
      activePeriod = b && item.period === 1 ? 1 : 0;
      appliedRanges = item.ranges;
      $("watch-name").value = item.name;
      $("watch-note").value = item.note || "";
      $("heat-window-error").textContent = "";
      renderWindows();
      $("watch-message").textContent = "已恢复位置、时段和筛选。" + (item.note ? " 备注：" + item.note : "");
    } catch { $("watch-message").textContent = "此条复盘记录无法恢复。"; }
  };

  function applyWindow() {
    let windows;
    try {
      windows = cameraHeatWindows(card.camera, start.valueAsNumber, end.valueAsNumber,
        compare.checked ? compareFrom.valueAsNumber : null);
    } catch (error) {
      $("heat-window-error").textContent = "未更新热图。" + error.message;
      return;
    }
    $("heat-window-error").textContent = "";
    appliedRanges = windows;
    renderWindows();
  }

  function renderWindows() {
    const isComparison = appliedRanges.length === 2;
    $("heat-views").classList.toggle("heat-comparison", isComparison);
    $("heat-period-picker").hidden = !isComparison;
    selectPeriod(isComparison ? activePeriod : 0);
    $("heat-compare-panel").hidden = !isComparison;
    $("heat-primary-heading").hidden = !isComparison;
    $("heat-comparison-note").hidden = !isComparison;
    appliedWindows = appliedRanges.map(([first, last]) =>
      heatmapForFrames(card.frames, card.camera, first, last, omitLowerEdge.checked));
    updateWatch();
    evidence.close();
    appliedWindows.forEach((heat, i) => {
      const panel = panels[i];
      const [,,width,height] = heat.bounds;
      panel.canvas.width = Math.min(width, 800);
      panel.canvas.height = Math.max(1, Math.round(panel.canvas.width * height / width));
      const interval = appliedRanges[i].map(frame => (frame / card.camera.fps).toFixed(2)).join("–");
      const observationText = heat.observations ? heat.observations + " 条有效活动观察" :
        heat.omitLowerEdge && heat.lowerEdge ? "没有其他可计入的活动观察" :
          "无有效活动观察，无法据此判断该区域是否有人";
      const edgeText = heat.lowerEdge ? " · " + (heat.omitLowerEdge ? "暂不计入 " : "含 ") +
        heat.lowerEdge + " 条疑似截断脚点" : "";
      panel.status.textContent = interval + " 秒 · " + heat.frameCount + " 帧 · " + observationText + edgeText +
        (heat.excluded ? " · 已略过 " + heat.excluded + " 条无效或冲突观察" : "");
      panel.links.replaceChildren();
      const peaks = heat.cells.map((cell,index) => ({...cell,index}))
        .filter(cell => cell.count).sort((a,b) => b.count - a.count || a.index - b.index).slice(0,3);
      for (const peak of peaks) {
        const button = document.createElement("button");
        button.type = "button";
        const seconds = (peak.frame / card.camera.fps).toFixed(2);
        const rate = (100 * peak.count / heat.frameCount).toFixed(1);
        button.textContent = "热区 " + (peak.index % HEAT_COLUMNS + 1) + "列 " +
          (Math.floor(peak.index / HEAT_COLUMNS) + 1) + "行 · " + rate + " 条/百帧 · 回看 " + seconds + " 秒";
        if (!heat.omitLowerEdge && heat.lowerEdgeCells[peak.index]) {
          button.textContent += "（疑似截断 " + heat.lowerEdgeCells[peak.index] + " 条）";
        }
        button.onclick = () => reviewCell(i, peak.index, button);
        panel.links.append(button);
      }
    });
    renderChanges();
    draw();
  }

  function renderChanges() {
    const visible = appliedWindows.length === 2;
    $("heat-changes").hidden = !visible;
    const list = $("heat-change-list");
    list.replaceChildren();
    const changes = visible ? largestHeatChanges(...appliedWindows) : [];
    $("heat-change-empty").hidden = changes.length > 0;
    for (const change of changes) {
      const item = document.createElement("li");
      const delta = (change.delta > 0 ? "+" : "") + change.delta.toFixed(1);
      item.append(heatCellLabel(change.index) + " · A " + change.a.toFixed(1) +
        " → B " + change.b.toFixed(1) + "（" + delta + " 条/百帧）");
      appliedWindows.forEach((heat, i) => {
        if (!heat.cells[change.index].count) return;
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = i === 0 ? "回看 A" : "回看 B";
        button.onclick = () => reviewCell(i, change.index, button);
        item.append(button);
      });
      list.append(item);
    }
  }

  function setComparisonControls() {
    $("heat-compare-timing").hidden = !compare.checked;
    compareFrom.disabled = !compare.checked;
  }

  function selectCamera() {
    selectedCell = null;
    card = byId.get(select.value);
    clearWatchForm();
    refreshWatchList();
    compare.checked = false;
    setComparisonControls();
    compare.disabled = card.camera.frames < 2;
    start.value = "0";
    // Round down for display without excluding the last frame at supported video rates.
    end.value = String(Math.floor(card.camera.duration_seconds * 1000) / 1000 || card.camera.duration_seconds);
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
  omitLowerEdge.addEventListener("change", renderWindows);
  compare.addEventListener("change", () => {
    setComparisonControls();
    if (compare.checked) {
      const {fps, frames} = card.camera;
      try {
        cameraHeatWindows(card.camera, start.valueAsNumber, end.valueAsNumber, end.valueAsNumber);
      } catch {
        start.value = "0";
        const midpoint = Math.floor(frames / 2) / fps;
        const shorter = Math.floor(midpoint * 1000) / 1000;
        end.value = String(shorter && heatFrameEdge(card.camera, shorter) === Math.floor(frames / 2) ? shorter : midpoint);
      }
      compareFrom.value = end.value;
    }
    applyWindow();
  });
  panels.forEach(({canvas}, panelIndex) => {
    canvas.addEventListener("click", event => {
      const rect = canvas.getBoundingClientRect();
      const column = Math.floor((event.clientX - rect.left) * HEAT_COLUMNS / rect.width);
      const row = Math.floor((event.clientY - rect.top) * HEAT_ROWS / rect.height);
      if (column >= 0 && column < HEAT_COLUMNS && row >= 0 && row < HEAT_ROWS) {
        reviewCell(panelIndex, row * HEAT_COLUMNS + column, panels[panelIndex].element);
      }
    });
  });

  select.value = cards.reduce((best, entry) =>
    entry.camera.observations > best.camera.observations ? entry : best).camera.id;
  selectCamera();
  $("heat-fieldset").disabled = false;
  omitLowerEdge.disabled = false;
}

function setupHeatEvidence() {
  const $ = id => document.getElementById(id);
  const panel = $("heat-evidence"), workspace = $("heat-workspace");
  const stage = $("heat-evidence-stage"), video = $("heat-evidence-video");
  const outline = $("heat-evidence-cell"), point = $("heat-evidence-point");
  const status = $("heat-evidence-state"), title = $("heat-evidence-title");
  let active = null;

  function ready() {
    if (!active || video.currentSrc !== active.source || video.seeking ||
        video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    stage.hidden = false;
    const atEvidence = Math.abs(video.currentTime - active.seconds) < .5 / active.fps;
    const mark = video.paused && atEvidence;
    outline.hidden = point.hidden = !mark;
    status.textContent = "当前 " + video.currentTime.toFixed(2) + " 秒" +
      (mark ? " · 选中热格与估计脚点" : "");
  }

  function seekFrame() {
    if (!active || video.currentSrc !== active.source) return;
    video.currentTime = active.seconds;
    ready();
  }

  video.addEventListener("loadedmetadata", seekFrame);
  for (const event of ["loadeddata", "seeked", "timeupdate", "pause", "play"]) {
    video.addEventListener(event, ready);
  }
  video.addEventListener("seeking", () => {
    outline.hidden = point.hidden = true;
  });
  video.addEventListener("error", () => {
    if (!active || (video.currentSrc && video.currentSrc !== active.source)) return;
    stage.hidden = true;
    status.textContent = "此路录像无法回看。已保存的热图仍可查看。";
  });

  function close(restoreFocus = false) {
    if (!active) return;
    const trigger = active.trigger;
    active = null;
    panel.hidden = true;
    workspace.classList.remove("has-evidence");
    video.pause();
    video.removeAttribute("src");
    video.load();
    if (restoreFocus && trigger instanceof HTMLElement && trigger.isConnected && !trigger.closest("[hidden]")) {
      trigger.focus();
    }
  }

  $("heat-evidence-close").onclick = () => close(true);
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape" && event.target !== video) {
      event.preventDefault();
      close(true);
    }
  });
  function show(card, moments, bounds, index, windowLabel, trigger) {
    const picker = $("heat-evidence-moments");
    picker.replaceChildren();
    picker.hidden = moments.length < 2;
    const buttons = moments.map((moment, i) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = (moment.frame / card.camera.fps).toFixed(2) + " 秒";
      button.onclick = () => selectMoment(i);
      picker.append(button);
      return button;
    });
    function selectMoment(i) {
      buttons.forEach((button,j) => button.setAttribute("aria-pressed", String(i === j)));
      locate(card, moments[i], bounds, index, windowLabel, trigger);
    }
    selectMoment(0);
    title.focus({preventScroll:true});
    const box = panel.getBoundingClientRect();
    if (window.matchMedia("(max-width: 1179px)").matches || box.bottom < 0 || box.top > window.innerHeight - 90) {
      panel.scrollIntoView({block: "start", behavior: "instant"});
    }
  }

  function locate(card, cell, bounds, index, windowLabel, trigger) {
    const {camera} = card;
    const source = card.video.src;
    const seconds = (cell.frame + .25) / camera.fps;
    active = {source, seconds, fps: camera.fps, trigger};
    $("heat-evidence-context").textContent = camera.id + " · " + windowLabel + " · " +
      heatCellLabel(index) + " · " + (cell.frame / camera.fps).toFixed(2) + " 秒";
    status.textContent = "正在定位录像…";
    const timingHint = camera.video_source === "transcoded_preview"
      ? "使用转码播放副本，脚点按原录像帧率定位。"
      : "定位帧标出选中热格和估计脚点，可播放查看前后经过。";
    $("heat-evidence-hint").textContent = (cell.atEdge ? "该脚点贴近分析画面下缘，可能因人体被截断而偏移。 " : "") + timingHint;
    stage.hidden = outline.hidden = point.hidden = true;

    const [left, top, width, height] = bounds;
    const cellWidth = width / HEAT_COLUMNS, cellHeight = height / HEAT_ROWS;
    function position(element, x, y) {
      element.style.left = (100 * x / camera.width) + "%";
      element.style.top = (100 * y / camera.height) + "%";
    }
    position(outline, left + index % HEAT_COLUMNS * cellWidth,
      top + Math.floor(index / HEAT_COLUMNS) * cellHeight);
    outline.style.width = (100 * cellWidth / camera.width) + "%";
    outline.style.height = (100 * cellHeight / camera.height) + "%";
    position(point, ...cell.foot);
    video.width = camera.width;
    video.height = camera.height;
    video.style.aspectRatio = camera.width + " / " + camera.height;
    panel.hidden = false;
    workspace.classList.add("has-evidence");
    video.pause();
    if (video.src !== source || video.error) video.src = source;
    else if (video.readyState >= HTMLMediaElement.HAVE_METADATA) seekFrame();

  }
  return {show, close};
}

function drawHeatPanel(canvas, heat, video, selectedCell) {
  const context = canvas.getContext("2d");
  const [left, top, width, height] = heat.bounds;
  context.fillStyle = "#17232d";
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (video) context.drawImage(video, left, top, width, height, 0, 0, canvas.width, canvas.height);

  const w = canvas.width / HEAT_COLUMNS, h = canvas.height / HEAT_ROWS;
  for (const [i, cell] of heat.cells.entries()) {
    if (!cell.count) continue;
    const strength = Math.sqrt(Math.min(1, cell.count / heat.frameCount));
    const green = Math.round(217 - 175 * strength);
    context.fillStyle = "rgba(255," + green + ",22," + (.22 + .57 * strength) + ")";
    const x = i % HEAT_COLUMNS * w, y = Math.floor(i / HEAT_COLUMNS) * h;
    context.fillRect(x, y, w, h);
    if (!heat.omitLowerEdge && heat.lowerEdgeCells[i]) {
      context.save();
      context.setLineDash([4, 3]);
      context.lineWidth = 2;
      context.strokeStyle = "#fff";
      context.strokeRect(x + 2, y + 2, w - 4, h - 4);
      context.restore();
    }
  }
  if (selectedCell !== null) {
    const x = selectedCell % HEAT_COLUMNS * w, y = Math.floor(selectedCell / HEAT_COLUMNS) * h;
    context.strokeStyle = "#fff";
    context.lineWidth = 2;
    context.strokeRect(x + 1, y + 1, w - 2, h - 2);
  }
}

if (typeof module !== "undefined") module.exports = {cameraHeatmap, cameraHeatWindows, largestHeatChanges};
