"use strict";
const assert = require("node:assert/strict");
const {entranceCrossings} = require("../walkflows/web/entrance.js");

const frame = (x, y, id = "one") => ({local_id: id, foot_x: x, foot_y: y});
const sequence = points => new Map(points.map((rows, i) => [i, rows]));
const line = [[0, 20], [100, 20]];
const count = (frames, segment = line) => entranceCrossings(sequence(frames), segment, 10, 3);
const roundTrip = [8, 10, 19, 21, 29, 30, 21, 19, 12, 10].map(y => [frame(50, y)]);
const events = count(roundTrip);
assert.deepEqual(events.map(e => [e.direction, e.frame, e.time]), [[1, 3, 0.25], [-1, 7, 0.65]]);
assert.deepEqual(count(roundTrip, line.toReversed()).map(e => e.direction), [-1, 1]);
assert.equal(count(roundTrip.map(rows => rows.map(row => ({...row, foot_x: 110})))).length, 0);
assert.equal(count(roundTrip.map(rows => rows.map(row => ({...row, foot_x: 100})))).length, 0);
assert.equal(count([8, 10, 19, 21, 19, 21, 19, 10].map(y => [frame(50, y)])).length, 0);
assert.equal(count([[frame(50, 8)], [frame(50, 10)], [], [frame(50, 29)], [frame(50, 30)]]).length, 0);
assert.equal(count([[frame(50, 8)], [frame(50, 10)], [frame(50, 19), frame(80, 26)], [frame(50, 29)], [frame(50, 30)]]).length, 0);
assert.equal(count([[frame(50, 8)], [frame(50, 10)], [frame(50, 20)], [frame(50, 29)], [frame(50, 30)]]).length, 1);
console.log("Entrance crossings passed: both directions, finite segment, jitter, gaps and ambiguous observations.");
