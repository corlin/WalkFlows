"use strict";
const assert = require("node:assert/strict");
const {cameraHeatmap} = require("../walkflows/web/camera_heatmap");
const camera = {width: 320, height: 120, analysis_roi: [160,0,160,120], fps: 2, frames: 8};
const row = (local_id, foot_x, foot_y) => ({local_id, foot_x:String(foot_x), foot_y:String(foot_y)});
const frames = new Map([
  [6,[row("a",165,5)]],
  [2,[row("a",165,5),row("dup",170,5),row("dup",180,5),row("",319,119),row("b",159,5)]],
  [1,[row("a",165,5),row("blank","",5)]],
  [3,[row("a",320,5),row("b",165,120),row("c",165,"Infinity")]],
  [4,[row("a",165,5)]],
]);
const heat = cameraHeatmap(frames,camera,.5,2);
assert.equal(heat.frameCount,3);
assert.equal(heat.observations,3);
assert.equal(heat.excluded,7);
assert.deepEqual(heat.cells[0],{count:2,frame:1});
assert.deepEqual(heat.cells.at(-1),{count:1,frame:2});
assert.equal(cameraHeatmap(frames,camera,2,4).frameCount,4);
assert.deepEqual(cameraHeatmap(frames,camera,2,4).cells[0],{count:2,frame:4});
assert.equal(cameraHeatmap(new Map(),camera,0,4).observations,0);
assert.equal(cameraHeatmap(frames,camera,3.51,3.52).frameCount,0);
console.log("Camera heatmap: calibrated-independent ROI, time bounds, observations, gaps and empty windows passed.");
