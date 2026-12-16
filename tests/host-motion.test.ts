import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AnimationClip, NumberKeyframeTrack, Object3D } from 'three';
import { catchFrame, hostMotion, HOST_CLIPS, type HostClips } from '../src/client/host-motion.js';

test('the shipped Host has a shared skin and the complete animation set', () => {
  const bytes = readFileSync(new URL('../src/client/assets/hollow-host.glb', import.meta.url));
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  assert.equal(gltf.skins.length, 1);
  assert.deepEqual(gltf.animations.map((a: AnimationClip) => a.name).sort(), [...HOST_CLIPS].sort());
  for (const clip of gltf.animations) {
    const duration = Math.max(...clip.samplers.map((s: {input: number}) => gltf.accessors[s.input].max[0]));
    const expected = { Catch: 2, Stagger: 1, Exorcism: 6 }[clip.name as string];
    if (expected) assert.equal(duration, expected);
  }
});

test('the paired pose tracks the authored target at any heading and lands at the server position', () => {
  const host = { x: 40, y: 14, z: 53 };
  const scale = 34.28;
  for (const angle of [0, 1.1, Math.PI, -2.45]) {
    const hunter = { x: host.x + 26 * Math.cos(angle), y: 14, z: host.z + 26 * Math.sin(angle) };
    const at = (frame: number) => catchFrame(frame / 60, host, hunter, angle, scale);
    for (const f of [11, 21, 31, 47]) {
      const p = at(f);
      const yaw = Math.PI / 2 - angle + p.hostTurn;
      const dx = (p.hunterX - p.hostX) / scale;
      const dz = (p.hunterZ - p.hostZ) / scale;
      assert.ok(Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw) + .34) < 1e-6);
      assert.ok(Math.abs(dx * Math.sin(yaw) + dz * Math.cos(yaw) - 1.105) < 1e-6);
    }
    assert.equal(at(11).lift, 0);
    assert.equal(at(31).lift, .62 * scale);
    assert.equal(at(31).smoke, 1);
    const end = at(60);
    assert.equal(end.fall, 1);
    assert.equal(end.hunterX, hunter.x);
    assert.equal(end.hunterZ, hunter.z);
    assert.equal(end.hostX, host.x);
    assert.equal(end.hostZ, host.z);
    assert.equal(end.lift + end.smoke + end.hunterTurn, 0);
  }
});

test('the mixer blends interrupted movement and samples all one-shots without wrapping', () => {
  const model = new Object3D();
  const clips = {} as HostClips;
  HOST_CLIPS.forEach((name, index) => {
    const start = index * 10;
    clips[name] = new AnimationClip(name, 1, [new NumberKeyframeTrack('.position[x]', [0, 1], [start, start + 1])]);
  });
  const update = hostMotion(model, clips);
  const base = { moving: false, sprinting: false, staggered: false, staggerSeconds: 1, catchProgress: null, exorcismProgress: null };
  const render = (state: Partial<Parameters<typeof update>[0]>, dt = .25) => {
    update({ ...base, ...state }, dt, .24, .12);
    return model.position.x;
  };
  assert.ok(render({}) < 1);
  assert.ok(render({ moving: true }) >= 10);
  const between = render({ sprinting: true }, .08);
  assert.ok(between > 10 && between < 20);
  assert.equal(render({}, 0), between);
  assert.ok(render({ sprinting: true }) >= 20);
  assert.equal(render({ catchProgress: .5 }), 30.5);
  assert.equal(render({ catchProgress: 1 }), 31);
  assert.equal(render({ staggered: true }), 40);
  assert.equal(render({ staggered: true }), 40.25);
  assert.equal(render({ exorcismProgress: .25 }), 50.25);
  assert.ok(render({}) < 1);
});
