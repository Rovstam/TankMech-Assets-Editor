import * as THREE from 'three';
import { OrbitControls } from './vendor/three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from './vendor/three/examples/jsm/loaders/GLTFLoader.js';

const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'bumpMap',
  'displacementMap',
  'alphaMap',
  'lightMap',
];

function disposeObject3D(root) {
  if (!root) return;
  const geometries = new Set();
  const materials = new Set();
  const textures = new Set();

  root.traverse((obj) => {
    if (obj.geometry && typeof obj.geometry.dispose === 'function') {
      geometries.add(obj.geometry);
    }
    const matList = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const mat of matList) {
      materials.add(mat);
      for (const slot of TEXTURE_SLOTS) {
        const tex = mat[slot];
        if (tex && typeof tex.dispose === 'function') {
          textures.add(tex);
        }
      }
    }
  });

  for (const geo of geometries) geo.dispose();
  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
}

function measureTextureSize(tex) {
  if (!tex || !tex.image) return { w: 0, h: 0 };
  const img = tex.image;
  const w = Number(img.naturalWidth || img.videoWidth || img.width) || 0;
  const h = Number(img.naturalHeight || img.videoHeight || img.height) || 0;
  return { w, h };
}

function rgbToHex(r, g, b) {
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function createViewport3D(containerEl) {
  if (!containerEl) {
    throw new Error('viewport3d: container element is required');
  }

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  containerEl.innerHTML = '';
  containerEl.appendChild(renderer.domElement);

  const scene = new THREE.Scene();

  // Balanced studio-style lighting for clean top-down & 3/4 sprite captures
  const ambientLight = new THREE.AmbientLight(0xffffff, 0.75);
  scene.add(ambientLight);

  const hemiLight = new THREE.HemisphereLight(0xdceeff, 0x303840, 0.85);
  hemiLight.position.set(0, 8, 0);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xffffff, 1.35);
  dirLight.position.set(4, 7, 5);
  scene.add(dirLight);

  const rimLight = new THREE.DirectionalLight(0x9be8d0, 0.45);
  rimLight.position.set(-4, 3, -5);
  scene.add(rimLight);

  const gridHelper = new THREE.GridHelper(4, 8, 0x364a52, 0x1e282d);
  gridHelper.position.y = 0;
  scene.add(gridHelper);

  const modelRoot = new THREE.Group();
  scene.add(modelRoot);

  const orthoFrustum = 1.45;
  const orthoCam = new THREE.OrthographicCamera(
    -orthoFrustum,
    orthoFrustum,
    orthoFrustum,
    -orthoFrustum,
    0.05,
    50
  );
  const perspCam = new THREE.PerspectiveCamera(40, 1, 0.05, 50);

  let activeCam = orthoCam;
  let currentPreset = 'iso';

  const controls = new OrbitControls(activeCam, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.target.set(0, 0.35, 0);

  let currentModel = null;
  let mixer = null;
  let clips = [];
  let activeClipAction = null;
  let active = false;
  let rafId = null;

  function renderOnce() {
    renderer.render(scene, activeCam);
  }

  function resize() {
    const rect = containerEl.getBoundingClientRect();
    const width = Math.floor(rect.width);
    const height = Math.floor(rect.height);
    if (width <= 0 || height <= 0) return;

    const aspect = width / height;
    renderer.setSize(width, height, false);

    orthoCam.left = -orthoFrustum * aspect;
    orthoCam.right = orthoFrustum * aspect;
    orthoCam.top = orthoFrustum;
    orthoCam.bottom = -orthoFrustum;
    orthoCam.updateProjectionMatrix();

    perspCam.aspect = aspect;
    perspCam.updateProjectionMatrix();

    renderOnce();
  }

  function setCameraPreset(preset) {
    currentPreset = preset === 'top' || preset === 'orbit' ? preset : 'iso';
    const target = new THREE.Vector3(0, 0.35, 0);

    if (currentPreset === 'top') {
      activeCam = orthoCam;
      orthoCam.up.set(0, 0, -1); // Keep +X right and -Z up in screen space
      orthoCam.position.set(0, 6, 0);
      target.set(0, 0, 0);
    } else if (currentPreset === 'iso') {
      activeCam = orthoCam;
      orthoCam.up.set(0, 1, 0);
      orthoCam.position.set(4.5, 4.2, 4.5);
    } else {
      activeCam = perspCam;
      perspCam.up.set(0, 1, 0);
      perspCam.position.set(3.2, 2.5, 3.6);
    }

    controls.object = activeCam;
    controls.target.copy(target);
    controls.enableRotate = currentPreset !== 'top';
    controls.update();
    activeCam.lookAt(target);
    renderOnce();
  }

  function clearCurrentModel() {
    if (mixer) {
      mixer.stopAllAction();
      if (currentModel) mixer.uncacheRoot(currentModel);
      mixer = null;
    }
    activeClipAction = null;
    clips = [];
    if (currentModel) {
      modelRoot.remove(currentModel);
      disposeObject3D(currentModel);
      currentModel = null;
    }
  }

  function showUnitVoxels(pixels, gridSize) {
    clearCurrentModel();

    const size = Number.isInteger(gridSize) && gridSize > 0 ? gridSize : 16;
    const cellWorld = 2.0 / size;
    const heightWorld = Math.max(cellWorld * 1.4, Math.min(0.28, cellWorld * 2.0));

    const group = new THREE.Group();
    const boxGeo = new THREE.BoxGeometry(cellWorld * 0.98, heightWorld, cellWorld * 0.98);
    const matCache = new Map();

    if (pixels instanceof Map) {
      for (const [key, hex] of pixels.entries()) {
        const parts = String(key).split(',');
        if (parts.length !== 2) continue;
        const x = Number(parts[0]);
        const y = Number(parts[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

        let mat = matCache.get(hex);
        if (!mat) {
          mat = new THREE.MeshStandardMaterial({
            color: new THREE.Color(hex),
            roughness: 0.65,
            metalness: 0.15,
          });
          matCache.set(hex, mat);
        }

        const mesh = new THREE.Mesh(boxGeo, mat);
        mesh.position.set(
          (x - (size - 1) / 2) * cellWorld,
          heightWorld / 2,
          (y - (size - 1) / 2) * cellWorld
        );
        group.add(mesh);
      }
    }

    if (group.children.length === 0) {
      boxGeo.dispose();
    }

    currentModel = group;
    modelRoot.add(currentModel);
    renderOnce();
  }

  function loadGlb(arrayBuffer, filename) {
    const glbBudget = window.TankMechEditor && window.TankMechEditor.glbBudget;
    if (!glbBudget) {
      return Promise.reject(new Error('glb-budget module is not loaded'));
    }

    const inspected = glbBudget.inspectGlbHeader(arrayBuffer);
    if (!inspected.valid) {
      return Promise.reject(new Error(inspected.error));
    }

    const loader = new GLTFLoader();
    return new Promise((resolve, reject) => {
      loader.parse(
        arrayBuffer,
        '',
        (gltf) => {
          try {
            clearCurrentModel();

            const root = gltf.scene || (gltf.scenes && gltf.scenes[0]) || new THREE.Group();

            // Measure exact scene statistics before normalizing transform
            let triangles = 0;
            let skinCount = 0;
            let morphTargetCount = 0;
            const uniqueTextures = new Set();
            let maxTextureWidth = 0;
            let maxTextureHeight = 0;

            root.traverse((obj) => {
              if (obj.isSkinnedMesh) {
                skinCount++;
              }
              if (obj.isMesh && obj.geometry) {
                const geo = obj.geometry;
                if (geo.index) {
                  triangles += Math.floor(geo.index.count / 3);
                } else if (geo.attributes && geo.attributes.position) {
                  triangles += Math.floor(geo.attributes.position.count / 3);
                }
                if (geo.morphAttributes && geo.morphAttributes.position) {
                  morphTargetCount += geo.morphAttributes.position.length;
                }
              }
              const matList = Array.isArray(obj.material)
                ? obj.material
                : obj.material
                  ? [obj.material]
                  : [];
              for (const mat of matList) {
                for (const slot of TEXTURE_SLOTS) {
                  const tex = mat[slot];
                  if (tex && tex.isTexture) {
                    uniqueTextures.add(tex);
                    const { w, h } = measureTextureSize(tex);
                    if (w > maxTextureWidth) maxTextureWidth = w;
                    if (h > maxTextureHeight) maxTextureHeight = h;
                  }
                }
              }
            });

            const loadedClips = Array.isArray(gltf.animations) ? gltf.animations : [];
            let maxClipFrames = 0;
            for (const clip of loadedClips) {
              const tracks = Array.isArray(clip.tracks) ? clip.tracks : [];
              for (const track of tracks) {
                const count = track && track.times ? track.times.length : 0;
                if (count > maxClipFrames) maxClipFrames = count;
              }
            }

            // Center and uniformly scale to fit nicely in a 2.0-unit box sitting on y = 0
            root.updateMatrixWorld(true);
            const box = new THREE.Box3().setFromObject(root);
            const size = new THREE.Vector3();
            const center = new THREE.Vector3();
            box.getSize(size);
            box.getCenter(center);

            const maxDim = Math.max(size.x, size.y, size.z);
            if (maxDim > 0 && Number.isFinite(maxDim)) {
              const scale = 2.0 / maxDim;
              root.scale.multiplyScalar(scale);
              root.position.set(
                -center.x * scale,
                -box.min.y * scale,
                -center.z * scale
              );
            }

            const wrapper = new THREE.Group();
            wrapper.add(root);
            currentModel = wrapper;
            modelRoot.add(currentModel);

            clips = loadedClips;
            if (clips.length > 0) {
              mixer = new THREE.AnimationMixer(root);
            }

            const stats = {
              triangles: Math.max(triangles, inspected.stats.triangles),
              textureCount: Math.max(uniqueTextures.size, inspected.stats.textureCount),
              maxTextureWidth,
              maxTextureHeight,
              clipCount: Math.max(clips.length, inspected.stats.clipCount),
              maxClipFrames,
              skinCount: Math.max(skinCount, inspected.stats.skinCount),
              morphTargetCount: Math.max(morphTargetCount, inspected.stats.morphTargetCount),
              extensionsUsed: inspected.stats.extensionsUsed,
              extensionsRequired: inspected.stats.extensionsRequired,
            };

            const budget = glbBudget.evaluateGlbBudget(stats);
            const clipNames = clips.map((c, idx) => c.name || `Clip ${idx + 1}`);

            renderOnce();
            resolve({
              filename: typeof filename === 'string' ? filename : 'model.glb',
              stats,
              budget,
              clipNames,
            });
          } catch (err) {
            reject(err);
          }
        },
        (error) => {
          const message = error instanceof Error ? error.message : String(error);
          reject(new Error(`GLTFLoader failed: ${message}`));
        }
      );
    });
  }

  function setGlbClip(clipIndex, normalizedTime) {
    if (!mixer || clips.length === 0) return false;
    const idx = Math.max(0, Math.min(clips.length - 1, Math.floor(Number(clipIndex) || 0)));
    const clip = clips[idx];
    if (!clip) return false;

    const action = mixer.clipAction(clip);
    if (activeClipAction !== action) {
      if (activeClipAction) {
        activeClipAction.stop();
      }
      activeClipAction = action;
      action.reset();
      action.play();
      action.paused = true;
    }

    const t = Math.max(0, Math.min(1, Number(normalizedTime) || 0));
    const duration = clip.duration > 0 ? clip.duration : 1;
    action.time = t * duration;
    mixer.update(0);
    renderOnce();
    return true;
  }

  function captureToPixels(gridSize) {
    const size = Number.isInteger(gridSize) && gridSize > 0 ? gridSize : 16;
    const prevGridVisible = gridHelper.visible;
    gridHelper.visible = false;
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, activeCam);

    const glCanvas = renderer.domElement;
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const ctx = off.getContext('2d');
    const pixels = new Map();

    if (ctx && glCanvas.width > 0 && glCanvas.height > 0) {
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, size, size);

      // Crop centered square from the 3D canvas so sprites aren't squished
      const side = Math.min(glCanvas.width, glCanvas.height);
      const sx = Math.floor((glCanvas.width - side) / 2);
      const sy = Math.floor((glCanvas.height - side) / 2);
      ctx.drawImage(glCanvas, sx, sy, side, side, 0, 0, size, size);

      const data = ctx.getImageData(0, 0, size, size).data;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const i = (y * size + x) * 4;
          if (data[i + 3] >= 128) {
            pixels.set(`${x},${y}`, rgbToHex(data[i], data[i + 1], data[i + 2]));
          }
        }
      }
    }

    gridHelper.visible = prevGridVisible;
    renderOnce();
    return pixels;
  }

  function captureClipToFrames(clipIndex, frameCount, gridSize) {
    const count = Math.max(1, Math.min(24, Math.floor(Number(frameCount) || 1)));
    const frames = [];
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : i / count;
      setGlbClip(clipIndex, t);
      frames.push(captureToPixels(gridSize));
    }
    return frames;
  }

  function tick() {
    if (!active) {
      rafId = null;
      return;
    }
    controls.update();
    renderOnce();
    rafId = requestAnimationFrame(tick);
  }

  function setActive(visible) {
    const next = Boolean(visible);
    if (next === active) return;
    active = next;
    if (active) {
      resize();
      if (rafId === null) {
        rafId = requestAnimationFrame(tick);
      }
    } else if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  setCameraPreset('iso');

  return {
    resize,
    setCameraPreset,
    showUnitVoxels,
    loadGlb,
    setGlbClip,
    captureToPixels,
    captureClipToFrames,
    setActive,
  };
}

window.TankMechEditor = window.TankMechEditor || {};
window.TankMechEditor.viewport3d = { createViewport3D };
window.dispatchEvent(new CustomEvent('tankmech:viewport3d-ready'));
