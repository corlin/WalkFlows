"use strict";

function showSavedCoverage(coverage) {
  const groups = coverage?.groups || [];
  const excluded = coverage?.excluded || [];
  const select = $("plane-coverage-group");
  const groupLabel = $("plane-coverage-group-label");
  const canvas = $("plane-coverage-canvas");
  const legend = $("plane-coverage-legend");
  const status = $("plane-coverage-status");
  const palette = ["#1565a9", "#a73e6b", "#006b49", "#925100", "#623ba1", "#a73a2b"];
  const reasons = {
    no_calibration: "尚无已保存的标定",
    no_coverage: "已标定，缺少覆盖区域",
    unknown_coordinate_system: "缺少共同坐标来源",
    invalid_projection: "覆盖区或投影无效"
  };

  const excludedList = $("plane-coverage-excluded");
  excludedList.replaceChildren();
  for (const camera of excluded) {
    const item = document.createElement("li");
    item.textContent = camera.id + " · " + (reasons[camera.reason] || "无法绘制覆盖区");
    excludedList.append(item);
  }
  excludedList.hidden = !excluded.length;

  const ordered = [...groups].sort((a, b) => b.cameras.length - a.cameras.length);
  groupLabel.hidden = ordered.length <= 1;
  select.replaceChildren();
  for (const [i, group] of ordered.entries()) {
    const option = document.createElement("option");
    option.value = String(i);
    const label = {
      reference_image_pixels: "参考画面 " + group.reference_camera + "（像素）",
      imported_mapping: "同批导入标定",
      calibration_bundle: "同批保存标定"
    }[group.kind];
    option.textContent = (i + 1) + " · " + label + " · " + group.cameras.length + " 路";
    select.append(option);
  }

  function changeGroup() {
    const group = ordered[Number(select.value)];
    canvas.hidden = !group;
    legend.replaceChildren();
    if (!group) {
      status.textContent = "暂无可绘制的已保存覆盖区。保存标定配置后，在该配置的标定页查看。";
      return;
    }

    const points = group.cameras.flatMap(camera => camera.polygon);
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    const margin = 30;
    const scale = Math.min((canvas.width - 2 * margin) / (maxX - minX),
                           (canvas.height - 2 * margin) / (maxY - minY));
    const midX = minX + (maxX - minX) / 2;
    const midY = minY + (maxY - minY) / 2;
    const yDirection = group.kind === "reference_image_pixels" ? 1 : -1;
    const layers = group.cameras.map((camera, i) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = true;
      input.addEventListener("change", draw);
      const color = palette[i % palette.length];
      const swatch = document.createElement("span");
      swatch.className = "plane-coverage-swatch";
      swatch.style.backgroundColor = color;
      swatch.setAttribute("aria-hidden", "true");
      label.append(input, swatch, document.createTextNode(camera.id));
      legend.append(label);
      return {camera, input, color};
    });

    function draw() {
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const {camera, input, color} of layers) {
        if (!input.checked) continue;
        ctx.beginPath();
        for (const [i, [x, y]] of camera.polygon.entries()) {
          const u = canvas.width / 2 + (x - midX) * scale;
          const v = canvas.height / 2 + (y - midY) * scale * yDirection;
          if (i === 0) ctx.moveTo(u, v);
          else ctx.lineTo(u, v);
        }
        ctx.closePath();
        ctx.fillStyle = color + "44";
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
      const shown = layers.filter(layer => layer.input.checked).length;
      const units = group.kind === "reference_image_pixels"
        ? "参考画面 " + group.reference_camera + " 的像素坐标"
        : "标定配置坐标";
      const separate = ordered.length > 1 ? " 其他坐标组可切换查看。" : "";
      status.textContent = "显示 " + shown + " / " + group.cameras.length + " 路 · " + units + "。" + separate;
    }

    draw();
  }

  select.addEventListener("change", changeGroup);
  changeGroup();
}
