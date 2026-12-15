"use strict";
const assert = require("node:assert/strict");
const {cameraHeatmap, cameraHeatWindows, largestHeatChanges} = require("../walkflows/web/camera_heatmap");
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
assert.deepEqual(heat.cells[0],{count:2,frame:1,foot:[165,5]});
assert.deepEqual(heat.cells.at(-1),{count:1,frame:2,foot:[319,119]});
assert.equal(cameraHeatmap(frames,camera,2,4).frameCount,4);
assert.deepEqual(cameraHeatmap(frames,camera,2,4).cells[0],{count:2,frame:4,foot:[165,5]});
assert.equal(cameraHeatmap(new Map(),camera,0,4).observations,0);
assert.equal(cameraHeatmap(frames,camera,3.51,3.52).frameCount,0);
const clip = {...camera, duration_seconds: 4};
assert.deepEqual(cameraHeatWindows(clip, .2, 1.2, 2.1), [[1, 3], [5, 7]]);
assert.deepEqual(cameraHeatWindows(clip, 0, 2, 2), [[0, 4], [4, 8]]);
assert.throws(() => cameraHeatWindows(clip, 0, 2, 2.1), /录像末尾/);
assert.throws(() => cameraHeatWindows(clip, 0, 2, 1.99), /时段 A/);
assert.throws(() => cameraHeatWindows(clip, 3.51, 3.52), /未包含视频帧/);
const fractional = {...clip, fps: 30000 / 1001, frames: 90};
assert.deepEqual(cameraHeatWindows(fractional, 0, 1.01, 1.4), [[0,31],[42,73]]);

const a = {frameCount: 10, cells: [0,4,2,5,1,0].map(count => ({count}))};
const b = {frameCount: 10, cells: [3,2,2,1,13,1].map(count => ({count}))};
assert.deepEqual(largestHeatChanges(a, b), [
  {index:4, a:10, b:130, delta:120}, {index:0, a:0, b:30, delta:30},
  {index:3, a:50, b:10, delta:-40}, {index:1, a:40, b:20, delta:-20}
]);
assert.deepEqual(largestHeatChanges(a, a), []);
console.log("Camera heatmap: ROI, time bounds, empty states, exact comparison frame counts and signed changes passed.");
