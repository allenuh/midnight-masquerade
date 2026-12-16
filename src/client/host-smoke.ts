import { BufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial } from 'three';
import type { catchFrame } from './host-motion.js';

// One camera-facing batch follows the Host in model space. The first particles
// fill the hollow mantle. The rest stream out of the Hunter during the lift.
export function createHostSmoke() {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(
    new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3,
  ));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.instanceCount = 104;
  const uniforms = {
    time: { value: 0 }, fade: { value: 0 }, trail: { value: 0 },
    frame: { value: 0 }, drain: { value: 0 }, lift: { value: 0 },
  };
  const material = new ShaderMaterial({
    transparent: true, depthWrite: false, uniforms,
    vertexShader: /* glsl */ `
      uniform float time, fade, trail, frame, drain, lift;
      varying vec2 corner;
      varying float alpha, shade;
      void main() {
        float i = float(gl_InstanceID);
        float seed = fract(i * .618034);
        vec3 p;
        float radius;
        shade = fract(i * .37);
        if (i < 44.) {
          float u = fract(seed + time * (.24 + .13 * shade));
          float a = 2.4 * i + time * 1.8;
          p = vec3(.22 * cos(a), 1.28 - u * (1.21 - .32 * trail),
                   .16 * sin(a) - .06 - u * (.18 + .76 * trail));
          radius = .09 + .105 * shade;
          alpha = fade * .52 * sin(3.14159 * u);
        } else {
          float u = fract((i - 44.) / 60. + frame * .035);
          float phase = 11. * u - frame * .31 + mod(i, 3.) * .82;
          float arc = sin(3.14159 * u);
          p = mix(vec3(-.37, .52 + lift, 1.105), vec3(-.1, .91 + lift, .20), u);
          p += arc * vec3(-.38 + .08 * sin(phase), .105 * cos(phase) - .29, .04 * sin(i));
          radius = .062 + .087 * shade;
          alpha = drain * fade * arc * .86;
        }
        vec4 center = modelViewMatrix * vec4(p, 1.);
        corner = position.xy;
        center.xy += corner * radius * length(modelViewMatrix[0].xyz);
        gl_Position = projectionMatrix * center;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 corner;
      varying float alpha, shade;
      void main() {
        float a = alpha * (1. - smoothstep(.08, 1., dot(corner, corner)));
        if (a < .005) discard;
        gl_FragColor = vec4(mix(vec3(.002, .001, .006), vec3(.058, .032, .092), shade), a);
      }`,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return {
    mesh,
    update(seconds: number, fade: number, trail: number, dt: number, pair: ReturnType<typeof catchFrame> | null, scale: number) {
      mesh.visible = fade > 0;
      uniforms.time.value = seconds;
      uniforms.fade.value = fade;
      uniforms.trail.value += (trail - uniforms.trail.value) * Math.min(1, dt * 8);
      uniforms.drain.value = pair?.smoke ?? 0;
      uniforms.frame.value = pair?.frame ?? 0;
      uniforms.lift.value = (pair?.lift ?? 0) / scale;
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}
