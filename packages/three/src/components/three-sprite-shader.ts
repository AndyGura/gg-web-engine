import { ParticleBlendMode, SpriteMaterial3dOptions } from '@gg-web-engine/core';
import {
  AdditiveBlending,
  Blending,
  BufferAttribute,
  BufferGeometry,
  Camera,
  InstancedBufferGeometry,
  MultiplyBlending,
  NormalBlending,
  ShaderMaterial,
  SubtractiveBlending,
  Texture,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
} from 'three';

// The shaders every camera-facing quad of this adapter is drawn with: particle systems, sprite
// batches (one instance per sprite) and single sprites (the per-sprite values in uniforms).

/**
 * The two places of `THREE_PARTICLE_VERTEX_SHADER` where `extendThreeParticleVertexShader` inserts
 * an app's own code: these marker lines stay in the built-in shader, so code inserted before them
 * keeps working when the rest of the shader changes.
 * - `declarations`: at file scope, after the built-in attributes, uniforms and varyings - for the
 *   app's own `uniform`s, `varying`s and functions.
 * - `mainEnd`: the end of `main()`, after `gl_Position`, the varyings and fog are written. In scope:
 *   every attribute, `corner` (the vertex's rotated offset from the anchor in the sprite's plane:
 *   in world units, or in pixels for a screen-sized sprite), `mvPosition` (the vertex in view space;
 *   the anchor's for a screen-sized sprite) and three.js's built-in uniforms (`projectionMatrix`,
 *   `viewMatrix`, `modelMatrix`, `cameraPosition`, ...).
 */
export const THREE_PARTICLE_VERTEX_HOOKS = {
  declarations: '// gg:particle-vertex-declarations',
  mainEnd: '// gg:particle-vertex-main-end',
} as const;

/**
 * The built-in vertex shader of particles and sprites: expands each instance of the unit quad
 * (`position.xy` in `-0.5..0.5`, `uv` in `0..1`) into a sprite of `particleSize` whose
 * `particleAnchor` point (fractions of the sprite as its image shows it, `0.5, 0.5` the center, `0.5,
 * 1` the middle of the bottom edge) is at `particleCenter`, rotated around that point by
 * `particleRotation` in its own plane and facing the camera (or, with the `GG_BILLBOARD_VERTICAL`
 * define, turning around world `Z` only). Passes `vUv` (the atlas region, `particleUv`, flipped for
 * the texture's `flipY` through the `uFlipY` uniform), `vColor` (`particleColor`: sRGB tint and
 * opacity) and `vExtra` (`particleExtra`) on, and supports fog. Defines switch the sprite features
 * on: `GG_SCREEN_SIZE` (`particleSize` in pixels of the renderer's size - CSS pixels of its canvas
 * -, `uPixelRatio` drawing-buffer pixels each, within the viewport being drawn, `uViewport`
 * drawing-buffer pixels large; always camera-facing), `GG_PIXEL_SNAP` (with it: the sprite's edges
 * on whole drawing-buffer pixels), `GG_DEPTH_BIAS` (`particleDepthBias` meters nearer the camera,
 * same place and size on screen, but never nearer than the camera's near plane, `uCameraNear`) and
 * `GG_SINGLE_SPRITE` (the `particle*` values are uniforms instead of instance attributes). Extend it
 * with `extendThreeParticleVertexShader` rather than by editing its text.
 */
export const THREE_PARTICLE_VERTEX_SHADER = /* glsl */ `
#include <fog_pars_vertex>
#ifdef GG_SINGLE_SPRITE
uniform vec3 particleCenter;
uniform vec2 particleSize;
uniform float particleRotation;
uniform vec4 particleColor;
uniform vec4 particleUv;
uniform vec2 particleAnchor;
uniform vec4 particleExtra;
  #ifdef GG_DEPTH_BIAS
uniform float particleDepthBias;
  #endif
#else
attribute vec3 particleCenter;
attribute vec2 particleSize;
attribute float particleRotation;
attribute vec4 particleColor;
attribute vec4 particleUv;
attribute vec2 particleAnchor;
attribute vec4 particleExtra;
  #ifdef GG_DEPTH_BIAS
attribute float particleDepthBias;
  #endif
#endif
uniform float uFlipY;
#ifdef GG_SCREEN_SIZE
uniform vec2 uViewport;
uniform float uPixelRatio;
#endif
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vExtra;
#ifdef GG_DEPTH_BIAS
uniform float uCameraNear;
// a view-space point moved so that what is at view depth \`depth\` comes \`bias\` nearer the camera, in
// the same place on screen: scaled towards the camera (perspective), or along the view axis
// (orthographic) - no nearer than just beyond the near plane, where it would be clipped, and never
// farther than it is for that
vec3 ggDepthBias(vec3 p, float depth, float bias) {
  // the near plane's depth, a hair farther (an orthographic camera's near may be 0 or negative)
  float nearest = uCameraNear + abs(uCameraNear) * 0.001 + 1e-5;
  float biased = max(depth - bias, min(depth, nearest));
  if (projectionMatrix[2][3] == -1.0) {
    return depth > 0.0 ? p * (biased / depth) : p;
  }
  return p + vec3(0.0, 0.0, depth - biased);
}
#endif
${THREE_PARTICLE_VERTEX_HOOKS.declarations}
void main() {
  // the quad's y is up, the anchor's (image coordinates) down: (0.5, 0.5) leaves the quad centered
  vec2 corner = (position.xy + vec2(0.5 - particleAnchor.x, particleAnchor.y - 0.5)) * particleSize;
  float c = cos(particleRotation);
  float s = sin(particleRotation);
  corner = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);
#if defined(GG_SCREEN_SIZE)
  vec4 mvPosition = modelViewMatrix * vec4(particleCenter, 1.0);
  #ifdef GG_DEPTH_BIAS
  mvPosition.xyz = ggDepthBias(mvPosition.xyz, -mvPosition.z, particleDepthBias);
  #endif
  gl_Position = projectionMatrix * mvPosition;
  // the corner in drawing-buffer pixels
  vec2 pixelOffset = corner * uPixelRatio;
  #ifdef GG_PIXEL_SNAP
  // the unturned sprite's top-left corner (drawing-buffer pixels, y up) rounded to a whole pixel
  vec2 anchorPixel = (gl_Position.xy / gl_Position.w * 0.5 + 0.5) * uViewport;
  vec2 topLeft = anchorPixel + vec2(-particleAnchor.x, particleAnchor.y) * particleSize * uPixelRatio;
  pixelOffset += floor(topLeft + 0.5) - topLeft;
  #endif
  gl_Position.xy += pixelOffset * 2.0 / uViewport * gl_Position.w;
#else
  #ifdef GG_BILLBOARD_VERTICAL
  vec3 worldCenter = (modelMatrix * vec4(particleCenter, 1.0)).xyz;
  vec2 toCamera = cameraPosition.xy - worldCenter.xy;
  float toCameraLength = length(toCamera);
  vec3 right = toCameraLength > 1e-6 ? vec3(-toCamera.y, toCamera.x, 0.0) / toCameraLength : vec3(1.0, 0.0, 0.0);
  vec4 mvPosition = viewMatrix * vec4(worldCenter + right * corner.x + vec3(0.0, 0.0, corner.y), 1.0);
    #ifdef GG_DEPTH_BIAS
  mvPosition.xyz = ggDepthBias(mvPosition.xyz, -(viewMatrix * vec4(worldCenter, 1.0)).z, particleDepthBias);
    #endif
  #else
  vec4 mvPosition = modelViewMatrix * vec4(particleCenter, 1.0);
    #ifdef GG_DEPTH_BIAS
  float centerDepth = -mvPosition.z;
    #endif
  mvPosition.xy += corner;
    #ifdef GG_DEPTH_BIAS
  mvPosition.xyz = ggDepthBias(mvPosition.xyz, centerDepth, particleDepthBias);
    #endif
  #endif
  gl_Position = projectionMatrix * mvPosition;
#endif
  // particleUv is in image coordinates (top-left origin, y down); the quad's top edge is uv.y = 1
  vec2 imageUv = vec2(particleUv.x + uv.x * particleUv.z, particleUv.y + (1.0 - uv.y) * particleUv.w);
  vUv = vec2(imageUv.x, uFlipY > 0.5 ? 1.0 - imageUv.y : imageUv.y);
  vColor = particleColor;
  vExtra = particleExtra;
#include <fog_vertex>
  ${THREE_PARTICLE_VERTEX_HOOKS.mainEnd}
}
`;

/**
 * Inserts an app's own GLSL into a particle (or sprite) material's vertex shader at the stable
 * `THREE_PARTICLE_VERTEX_HOOKS` - the way to adjust the built-in shader (an extra screen-space
 * offset, a wobble) from the `material` option without matching its text. The markers stay, so
 * several calls add up. Sets `needsUpdate`; returns `material`. Throws if `material.vertexShader`
 * lacks a marker it would insert at (a shader not built from `THREE_PARTICLE_VERTEX_SHADER`).
 *
 * @example
 * ```ts
 * // every sprite drawn 20 px higher on screen whatever its distance, on a canvas 1080 px tall
 * // (clip space spans 2 units from the bottom of the canvas to its top)
 * const lift = { value: (2 * 20) / 1080 };
 * world.addParticleSystem(
 *   {
 *     capacity: 64,
 *     material: m => {
 *       m.uniforms.uLift = lift;
 *       return extendThreeParticleVertexShader(m, {
 *         declarations: 'uniform float uLift;',
 *         mainEnd: 'gl_Position.y += uLift * gl_Position.w;',
 *       });
 *     },
 *   },
 *   { lifetime: 1 },
 * );
 * ```
 */
export function extendThreeParticleVertexShader(
  material: ShaderMaterial,
  code: { declarations?: string; mainEnd?: string },
): ShaderMaterial {
  let shader = material.vertexShader;
  for (const hook of ['declarations', 'mainEnd'] as const) {
    const inserted = code[hook];
    if (inserted === undefined) {
      continue;
    }
    const marker = THREE_PARTICLE_VERTEX_HOOKS[hook];
    if (!shader.includes(marker)) {
      throw new Error(`The particle vertex shader has no "${marker}" line to insert code at`);
    }
    shader = shader.replace(marker, () => `${inserted}\n${marker}`);
  }
  material.vertexShader = shader;
  material.needsUpdate = true;
  return material;
}

/**
 * The built-in fragment shader of particles and sprites: texture (`GG_USE_MAP`) times tint, alpha
 * from the texture (or, with `GG_TEXTURE_ALPHA_BRIGHTNESS`, its brightest channel as stored in the
 * image, i.e. in the output color space) times opacity, `uAlphaTest`
 * discard, tone mapping, output color space and fog (faded out instead of mixed towards the fog
 * color with `GG_FOG_FADE`, for blend modes that add or darken), and premultiplied output - by the
 * alpha, or by the opacity alone with `GG_PREMULTIPLIED_INPUT`.
 */
export const THREE_PARTICLE_FRAGMENT_SHADER = /* glsl */ `
#include <fog_pars_fragment>
#ifdef GG_USE_MAP
uniform sampler2D map;
#endif
uniform float uAlphaTest;
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vExtra;
void main() {
#ifdef GG_USE_MAP
  vec4 texel = texture2D(map, vUv);
#else
  vec4 texel = vec4(1.0);
#endif
#ifdef GG_TEXTURE_ALPHA_BRIGHTNESS
  // brightness as stored in the image (output color space), not of the linearized texel
  vec3 imageColor = linearToOutputTexel(vec4(texel.rgb, 1.0)).rgb;
  float textureAlpha = max(imageColor.r, max(imageColor.g, imageColor.b)) * texel.a;
#else
  float textureAlpha = texel.a;
#endif
  vec3 color = texel.rgb * sRGBTransferEOTF(vec4(vColor.rgb, 1.0)).rgb;
  float opacity = vColor.a;
#ifdef USE_FOG
  #ifdef FOG_EXP2
  float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
  #else
  float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  #ifdef GG_FOG_FADE
  opacity *= 1.0 - fogFactor;
  #endif
#endif
  float alpha = textureAlpha * opacity;
  if (alpha <= uAlphaTest) discard;
  gl_FragColor = vec4(color, alpha);
#include <tonemapping_fragment>
#include <colorspace_fragment>
#if defined(USE_FOG) && !defined(GG_FOG_FADE)
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
#endif
#ifdef GG_PREMULTIPLIED_INPUT
  gl_FragColor.rgb *= opacity;
#else
  gl_FragColor.rgb *= alpha;
#endif
}
`;

const BLENDING: Record<ParticleBlendMode, Blending> = {
  normal: NormalBlending,
  additive: AdditiveBlending,
  multiply: MultiplyBlending,
  subtractive: SubtractiveBlending,
  premultiplied: NormalBlending,
};

/** What `createThreeSpriteMaterial` builds a material for. */
export type ThreeSpriteMaterialOptions = SpriteMaterial3dOptions<Texture> & {
  /** One sprite: its values in uniforms (`GG_SINGLE_SPRITE`) rather than instance attributes. */
  single?: boolean;
  /** Reads a depth bias (`GG_DEPTH_BIAS`). */
  depthBias?: boolean;
  /** Screen-sized sprites: edges on whole pixels (`GG_PIXEL_SNAP`). */
  pixelSnap?: boolean;
  /** The material's `name`. */
  name?: string;
};

/**
 * The built-in material of particles and sprites for `options`: a `ShaderMaterial` with the shaders
 * above, the blend mode as three.js blending with `premultipliedAlpha` (the shader outputs
 * premultiplied color), `transparent`, depth test/write and fog from the options. A single sprite's
 * material has its `particle*` uniforms; every one has `uViewport`/`uPixelRatio` and `uCameraNear`,
 * set per draw by `setSpriteDrawUniforms`.
 */
export function createThreeSpriteMaterial(options: ThreeSpriteMaterialOptions): ShaderMaterial {
  const blending = options.blending ?? 'normal';
  const defines: Record<string, string> = {};
  if (options.texture) {
    defines.GG_USE_MAP = '';
  }
  if (options.sizeMode === 'screen') {
    defines.GG_SCREEN_SIZE = '';
    if (options.pixelSnap) {
      defines.GG_PIXEL_SNAP = '';
    }
  } else if (options.billboard === 'vertical') {
    defines.GG_BILLBOARD_VERTICAL = '';
  }
  if (options.textureAlpha === 'brightness') {
    defines.GG_TEXTURE_ALPHA_BRIGHTNESS = '';
  }
  if (blending === 'premultiplied') {
    defines.GG_PREMULTIPLIED_INPUT = '';
  }
  if (blending === 'additive' || blending === 'multiply' || blending === 'subtractive') {
    defines.GG_FOG_FADE = '';
  }
  if (options.depthBias) {
    defines.GG_DEPTH_BIAS = '';
  }
  if (options.single) {
    defines.GG_SINGLE_SPRITE = '';
  }
  // `UniformsUtils.merge` clones every texture it finds (and turns a render-target texture into
  // `null`), so the map uniform is assigned outside the merge to keep the app's own texture object.
  const uniforms = UniformsUtils.merge([
    UniformsLib.fog,
    {
      uFlipY: { value: 1 },
      uAlphaTest: { value: options.alphaTest ?? 0 },
      uViewport: { value: new Vector2(1, 1) },
      uPixelRatio: { value: 1 },
      uCameraNear: { value: 0 },
    },
  ]);
  uniforms.map = { value: options.texture ?? null };
  if (options.single) {
    Object.assign(uniforms, {
      particleCenter: { value: new Vector3() },
      particleSize: { value: new Vector2(1, 1) },
      particleRotation: { value: 0 },
      particleColor: { value: new Vector4(1, 1, 1, 1) },
      particleUv: { value: new Vector4(0, 0, 1, 1) },
      particleAnchor: { value: new Vector2(0.5, 0.5) },
      particleExtra: { value: new Vector4() },
      particleDepthBias: { value: 0 },
    });
  }
  return new ShaderMaterial({
    name: options.name ?? 'GgSpriteMaterial',
    uniforms,
    defines,
    vertexShader: THREE_PARTICLE_VERTEX_SHADER,
    fragmentShader: THREE_PARTICLE_FRAGMENT_SHADER,
    blending: BLENDING[blending],
    premultipliedAlpha: true,
    transparent: true,
    depthTest: options.depthTest ?? true,
    depthWrite: options.depthWrite ?? false,
    fog: options.fog ?? true,
  });
}

const currentViewport = new Vector4();

/**
 * Writes what a draw by `renderer` with `camera` changes in a sprite material's uniforms (any one
 * `createThreeSpriteMaterial` built, or a material without them): `uViewport`, the viewport being
 * drawn in drawing-buffer pixels (also inside a render target or a `setViewport` region),
 * `uPixelRatio`, the renderer's pixel ratio, and `uCameraNear`, the camera's near plane. Call it
 * right before the draw: the viewport is the renderer's current one.
 */
export function setSpriteDrawUniforms(
  uniforms: ShaderMaterial['uniforms'] | undefined,
  camera: Camera,
  renderer: WebGLRenderer | null,
): void {
  if (!uniforms) {
    return;
  }
  if (renderer && uniforms.uViewport) {
    renderer.getCurrentViewport(currentViewport);
    uniforms.uViewport.value.set(currentViewport.z || 1, currentViewport.w || 1);
    uniforms.uPixelRatio.value = renderer.getPixelRatio();
  }
  if (uniforms.uCameraNear) {
    uniforms.uCameraNear.value = (camera as Camera & { near?: number }).near ?? 0;
  }
}

/** Turns a material's `GG_USE_MAP` define on or off for `texture` (a texture swapped at runtime). */
export function setSpriteMaterialTexture(material: ShaderMaterial, texture: Texture | null): void {
  const hadMap = material.defines?.GG_USE_MAP !== undefined;
  if (material.uniforms?.map) {
    material.uniforms.map.value = texture;
  }
  if (material.defines && hadMap !== !!texture) {
    if (texture) {
      material.defines.GG_USE_MAP = '';
    } else {
      delete material.defines.GG_USE_MAP;
    }
    material.needsUpdate = true;
  }
}

/** Quad corners, two triangles, counter-clockwise from the front. */
const QUAD_POSITIONS = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
const QUAD_UVS = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
const QUAD_INDEX = [0, 1, 2, 0, 2, 3];

/** The unit quad the shaders above expand: instanced (particles, batches) or not (a single sprite). */
export function createSpriteQuadGeometry(instanced: true): InstancedBufferGeometry;
export function createSpriteQuadGeometry(instanced: false): BufferGeometry;
export function createSpriteQuadGeometry(instanced: boolean): BufferGeometry {
  const geometry = instanced ? new InstancedBufferGeometry() : new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(QUAD_POSITIONS, 3));
  geometry.setAttribute('uv', new BufferAttribute(QUAD_UVS, 2));
  geometry.setIndex(QUAD_INDEX);
  return geometry;
}
