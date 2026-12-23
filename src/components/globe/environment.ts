/**
 * Static Earth environment for the globe: planet, graticule, atmosphere,
 * clouds, starfield and lights. Everything here is built once per mount and
 * only the sun direction and the cloud drift change per frame.
 */
import * as THREE from "three";

import { publicAssetUrl } from "@/lib/dataAccess";
import { sunDirectionScene, type Vector3 } from "@/lib/orbit";

// Local copies live under /public/textures so the app works fully offline.
// Sourced once from threejs.org/examples/textures/planets/ — see README attribution.
const EARTH_COLOR = publicAssetUrl("/textures/earth_atmos_2048.webp");
const EARTH_NORMAL = publicAssetUrl("/textures/earth_normal_2048.webp");
const EARTH_SPECULAR = publicAssetUrl("/textures/earth_specular_2048.webp");
const EARTH_CLOUDS = publicAssetUrl("/textures/earth_clouds_1024.webp");
// NASA Black Marble 2016 night lights, public domain (see README attribution).
const EARTH_NIGHT = publicAssetUrl("/textures/earth_night_2048.webp");

const STAR_COUNT = 1800;
/** Radians per second: one slow drift so clouds move the same at any frame rate. */
const CLOUD_DRIFT_RAD_PER_SEC = 0.0018;
/** Additive gain for the city-lights texture on the night side. */
const NIGHT_LIGHT_INTENSITY = 1.4;

/**
 * Latitude/longitude wireframe for the globe. Built as explicit segments so
 * the result is a clean graticule rather than a triangulated wireframe.
 */
function createGraticule(radius: number, latStep = 15, lonStep = 15, curveStep = 4) {
  const points: number[] = [];
  const push = (latA: number, lonA: number, latB: number, lonB: number) => {
    for (const [lat, lon] of [[latA, lonA], [latB, lonB]]) {
      const phi = (lat * Math.PI) / 180;
      const theta = (lon * Math.PI) / 180;
      points.push(
        radius * Math.cos(phi) * Math.cos(theta),
        radius * Math.sin(phi),
        -radius * Math.cos(phi) * Math.sin(theta)
      );
    }
  };

  for (let lat = -90 + latStep; lat < 90; lat += latStep) {
    for (let lon = -180; lon < 180; lon += curveStep) {
      push(lat, lon, lat, lon + curveStep);
    }
  }
  for (let lon = -180; lon < 180; lon += lonStep) {
    for (let lat = -90; lat < 90; lat += curveStep) {
      push(lat, lon, lat + curveStep, lon);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  const material = new THREE.LineBasicMaterial({
    color: "#6d8ba8",
    transparent: true,
    opacity: 0.1,
    depthWrite: false
  });
  return new THREE.LineSegments(geometry, material);
}

/**
 * Sun-aware atmosphere. The shell is back-faced and lit per pixel: the limb
 * facing the sun glows sky blue, the terminator picks up a warm sunset tint,
 * and the night limb drops to a faint deep-blue rim instead of glowing at full
 * strength on the dark side.
 */
const ATMOSPHERE_VERTEX = /* glsl */ `
  varying vec3 vViewPos;
  varying vec3 vCenter;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mv.xyz;
    vCenter = (modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    gl_Position = projectionMatrix * mv;
  }
`;

export const ATMOSPHERE_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uSunDir;
  uniform float uIntensity;
  varying vec3 vViewPos;
  varying vec3 vCenter;
  void main() {
    vec3 rayDir = normalize(vViewPos);
    float along = dot(vCenter, rayDir);
    // Perpendicular distance from this view ray to the planet centre, in Earth
    // radii. During a low chase the eye can be inside the shell. Rays pointing
    // away from Earth must not see a second halo behind the camera.
    if (along <= 0.0) discard;
    vec3 limbOffset = rayDir * along - vCenter;
    float perp = length(limbOffset);
    // Outward surface normal on the limb: the vector from the planet centre to
    // the closest approach point. The guard keeps a centre-piercing ray finite.
    vec3 limbNormal = limbOffset / max(perp, 1e-4);
    // A narrow, bright lower rim and a fainter diffuse upper layer.
    float height = max(perp - 1.0, 0.0);
    float halo = (0.72 * exp2(-height * 70.0) + 0.28 * exp2(-height * 20.0))
               * (1.0 - smoothstep(0.13, 0.17, height));

    vec3 sunView = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
    float sunDot = dot(limbNormal, sunView);
    float daylight = smoothstep(-0.22, 0.38, sunDot);
    float twilight = 1.0 - smoothstep(0.0, 0.19, abs(sunDot));

    vec3 night = vec3(0.06, 0.16, 0.38);
    vec3 dusk = vec3(1.0, 0.612, 0.4);
    vec3 color = mix(night, uColor, daylight);
    color = mix(color, dusk, twilight * 0.72);

    // Night limb keeps ~12% of the rim so the planet still has an edge.
    float alpha = halo * uIntensity * mix(0.12, 1.0, daylight);
    gl_FragColor = vec4(color, alpha);
    #include <colorspace_fragment>
  }
`;

function createStars() {
  const positions = new Float32Array(STAR_COUNT * 3);
  const colors = new Float32Array(STAR_COUNT * 3);
  // Rough spectral mix: warm K/M, white A/F, cool B-type blue-white.
  const tints = [
    new THREE.Color("#ffd9a0"),
    new THREE.Color("#fff4e8"),
    new THREE.Color("#ffffff"),
    new THREE.Color("#cfe0ff"),
    new THREE.Color("#aac4ff")
  ];
  const tint = new THREE.Color();
  for (let i = 0; i < STAR_COUNT; i += 1) {
    const r = 35 + Math.random() * 35;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

    tint.copy(tints[Math.floor(Math.random() * tints.length)]);
    // Magnitude variance: most stars faint, a few bright.
    const brightness = 0.35 + Math.pow(Math.random(), 3) * 0.65;
    colors[i * 3] = tint.r * brightness;
    colors[i * 3 + 1] = tint.g * brightness;
    colors[i * 3 + 2] = tint.b * brightness;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const material = new THREE.PointsMaterial({
    vertexColors: true,
    size: 0.04,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.9
  });
  return { points: new THREE.Points(geometry, material), geometry, material };
}

export type GlobeEnvironment = {
  earth: THREE.Mesh;
  earthMat: THREE.MeshPhongMaterial;
  graticule: THREE.LineSegments;
  atmosphere: THREE.Mesh;
  atmosphereMat: THREE.ShaderMaterial;
  cloudMesh: THREE.Mesh;
  cloudMat: THREE.MeshPhongMaterial;
  stars: THREE.Points;
  starsGeo: THREE.BufferGeometry;
  starsMat: THREE.PointsMaterial;
  ambient: THREE.AmbientLight;
  sunLight: THREE.DirectionalLight;
  textures: THREE.Texture[];
  updateSun(sunDir: Vector3): void;
  tick(dt: number): void;
  dispose(): void;
};

export function createGlobeEnvironment(sceneTime: Date): GlobeEnvironment {
  let disposed = false;
  const textures: THREE.Texture[] = [];
  const textureLoader = new THREE.TextureLoader();
  const loadTexture = (url: string, onLoad: (texture: THREE.Texture) => void) => {
    const texture = textureLoader.load(url, (loaded) => {
      if (disposed) {
        loaded.dispose();
        return;
      }
      onLoad(loaded);
    });
    textures.push(texture);
  };

  // Uniforms live outside the material so a texture that finishes loading
  // before the first compile still lands in the shader.
  const nightUniforms = {
    uNightMap: { value: null as THREE.Texture | null },
    uHasNightMap: { value: 0 },
    uSunDir: { value: new THREE.Vector3(1, 0, 0) }
  };

  const earthMat = new THREE.MeshPhongMaterial({
    shininess: 12,
    specular: new THREE.Color("#2b2f36"),
    emissive: new THREE.Color("#06122a"),
    emissiveIntensity: 0.85
  });
  // Night lights ride on top of the Phong shading. The planet is never rotated,
  // so the model normal already is the Earth-fixed world normal.
  earthMat.onBeforeCompile = (shader) => {
    shader.uniforms.uNightMap = nightUniforms.uNightMap;
    shader.uniforms.uHasNightMap = nightUniforms.uHasNightMap;
    shader.uniforms.uSunDir = nightUniforms.uSunDir;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vNightWorldNormal;")
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvNightWorldNormal = normalize(mat3(modelMatrix) * objectNormal);"
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform sampler2D uNightMap;
uniform float uHasNightMap;
uniform vec3 uSunDir;
varying vec3 vNightWorldNormal;`
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
// Approximate the increasing atmospheric path length towards the horizon.
// Use the geometric normal so terrain texture cannot move the sunset band.
vec3 surfaceDir = normalize(vNightWorldNormal);
float sunHeight = dot(surfaceDir, uSunDir);
float grazing = 1.0 - clamp(dot(mat3(viewMatrix) * surfaceDir, normalize(vViewPosition)), 0.0, 1.0);
float limb = grazing * grazing;
limb *= limb;
float daylight = smoothstep(-0.18, 0.24, sunHeight);
float dusk = 1.0 - smoothstep(0.0, 0.16, abs(sunHeight));
vec3 haze = mix(vec3(0.002, 0.006, 0.022), vec3(0.065, 0.26, 0.56), daylight);
totalEmissiveRadiance += mix(haze, vec3(0.32, 0.11, 0.045), dusk) * limb;
totalEmissiveRadiance += vec3(0.022, 0.006, 0.001) * dusk;

// vMapUv only exists with USE_MAP, i.e. once the albedo texture has loaded.
#ifdef USE_MAP
  if (uHasNightMap > 0.5) {
    float nightWeight = 1.0 - smoothstep(-0.15, 0.1, sunHeight);
    totalEmissiveRadiance += texture2D(uNightMap, vMapUv).rgb * nightWeight * (1.0 - 0.7 * limb) * ${NIGHT_LIGHT_INTENSITY.toFixed(2)};
  }
#endif`
      );
  };
  loadTexture(EARTH_COLOR, (t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    earthMat.map = t;
    if (nightUniforms.uHasNightMap.value) earthMat.emissiveIntensity = 0;
    earthMat.needsUpdate = true;
  });
  loadTexture(EARTH_NORMAL, (t) => {
    earthMat.normalMap = t;
    earthMat.normalScale = new THREE.Vector2(0.8, 0.8);
    earthMat.needsUpdate = true;
  });
  loadTexture(EARTH_SPECULAR, (t) => {
    earthMat.specularMap = t;
    earthMat.needsUpdate = true;
  });
  loadTexture(EARTH_NIGHT, (t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    nightUniforms.uNightMap.value = t;
    nightUniforms.uHasNightMap.value = 1;
    // The night sampler depends on the day texture's UVs.
    if (earthMat.map) earthMat.emissiveIntensity = 0;
  });

  // The Earth stays fixed in the Earth-fixed frame: no rotation is ever applied.
  const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 96), earthMat);
  const graticule = createGraticule(1.002);

  const atmosphereMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color("#56b4ff") },
      uSunDir: nightUniforms.uSunDir,
      uIntensity: { value: 0.78 }
    },
    vertexShader: ATMOSPHERE_VERTEX,
    fragmentShader: ATMOSPHERE_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    depthWrite: false
  });
  const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(1.18, 64, 64), atmosphereMat);

  const cloudMat = new THREE.MeshPhongMaterial({
    map: null,
    specular: 0x000000,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    depthWrite: false
  });
  const cloudMesh = new THREE.Mesh(new THREE.SphereGeometry(1.012, 96, 96), cloudMat);
  cloudMesh.visible = false;
  loadTexture(EARTH_CLOUDS, (t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    cloudMat.map = t;
    cloudMat.needsUpdate = true;
    cloudMesh.visible = true;
  });

  const { points: stars, geometry: starsGeo, material: starsMat } = createStars();

  // Soft blue fill keeps the night hemisphere from collapsing into the black
  // background; the sun-aligned key light paints the day side and terminator.
  const ambient = new THREE.AmbientLight("#7fa0d4", 0.18);
  const sunLight = new THREE.DirectionalLight("#fff4e0", 4.2);

  const updateSun = (sunDir: Vector3) => {
    const direction = nightUniforms.uSunDir.value;
    direction.set(sunDir.x, sunDir.y, sunDir.z).normalize();
    sunLight.position.copy(direction).multiplyScalar(8);
  };
  updateSun(sunDirectionScene(sceneTime));

  const tick = (dt: number) => {
    // Frame-rate independent cloud drift. The atmosphere shell is radially
    // symmetric, so spinning it was a no-op.
    cloudMesh.rotation.y += dt * CLOUD_DRIFT_RAD_PER_SEC;
  };

  const dispose = () => {
    disposed = true;
    earth.geometry.dispose();
    earthMat.dispose();
    graticule.geometry.dispose();
    (graticule.material as THREE.Material).dispose();
    atmosphere.geometry.dispose();
    atmosphereMat.dispose();
    cloudMesh.geometry.dispose();
    cloudMat.dispose();
    starsGeo.dispose();
    starsMat.dispose();
    for (const texture of textures) texture.dispose();
  };

  return {
    earth,
    earthMat,
    graticule,
    atmosphere,
    atmosphereMat,
    cloudMesh,
    cloudMat,
    stars,
    starsGeo,
    starsMat,
    ambient,
    sunLight,
    textures,
    updateSun,
    tick,
    dispose
  };
}
