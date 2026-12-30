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

function createViewport3D(containerEl, options) {
  if (!containerEl) {
    throw new Error('viewport3d: container element is required');
  }
  const onCameraChange = options && typeof options.onCameraChange === 'function'
    ? options.onCameraChange
    : null;

  const contextAttempts = [
    { antialias: true, alpha: true, preserveDrawingBuffer: true, failIfMajorPerformanceCaveat: false },
    { antialias: false, alpha: true, preserveDrawingBuffer: true, failIfMajorPerformanceCaveat: false },
    { antialias: false, alpha: true, preserveDrawingBuffer: false, failIfMajorPerformanceCaveat: false },
    {},
  ];

  let chosenCanvas = null;
  let chosenGl = null;
  let chosenAttrs = null;
  let creationError = '';
  let rootErrorMessage = '';

  for (const attrs of contextAttempts) {
    const canvas = document.createElement('canvas');
    const onCreationError = (event) => {
      if (!creationError && event && typeof event.statusMessage === 'string' && event.statusMessage.trim()) {
        creationError = event.statusMessage.trim();
      }
    };
    canvas.addEventListener('webglcontextcreationerror', onCreationError);
    let gl = null;
    try {
      gl = canvas.getContext('webgl2', attrs);
    } catch (err) {
      if (!rootErrorMessage) {
        rootErrorMessage = err instanceof Error ? err.message : String(err);
      }
    } finally {
      canvas.removeEventListener('webglcontextcreationerror', onCreationError);
    }
    if (gl) {
      chosenCanvas = canvas;
      chosenGl = gl;
      chosenAttrs = attrs;
      break;
    }
  }

  let renderer = null;
  if (chosenGl && chosenCanvas && chosenAttrs) {
    try {
      renderer = new THREE.WebGLRenderer({
        canvas: chosenCanvas,
        context: chosenGl,
        antialias: Boolean(chosenAttrs.antialias),
        alpha: true,
        preserveDrawingBuffer: Boolean(chosenAttrs.preserveDrawingBuffer),
        failIfMajorPerformanceCaveat: false,
      });
    } catch (err) {
      rootErrorMessage = err instanceof Error ? err.message : String(err);
    }
  }

  if (!renderer) {
    let webgl1Supported = false;
    try {
      const probeCanvas = document.createElement('canvas');
      const gl1 = probeCanvas.getContext('webgl');
      if (gl1) {
        webgl1Supported = true;
        gl1.getExtension('WEBGL_lose_context')?.loseContext();
      }
    } catch {
      webgl1Supported = false;
    }
    const isOpaqueOrigin =
      typeof window !== 'undefined' &&
      (window.origin === 'null' || (window.location && window.location.origin === 'null'));
    let inIframe = false;
    try {
      inIframe = window !== window.top;
    } catch {
      inIframe = true;
    }
    const errorMessage = rootErrorMessage || 'WebGL 2 context could not be created.';
    const error = new Error(errorMessage);
    error.diagnostics = {
      errorMessage,
      creationError,
      webgl2Supported: false,
      webgl1Supported,
      isOpaqueOrigin,
      inIframe,
    };
    throw error;
  }

  renderer.domElement.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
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
  let modelTransform = {
    modelYawDeg: 0,
    modelOffset: [0, 0, 0],
    modelScale: 1,
  };
  let teamPreview = {
    enabled: false,
    teamColor: null,
    splitMode: 'off',
  };
  let previewSuspended = false;

  const PREVIEW_HEX_RE = /^#[0-9a-f]{6}$/i;

  function forEachModelMaterial(root, fn) {
    if (!root) return;
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      const matList = Array.isArray(obj.material)
        ? obj.material
        : obj.material
          ? [obj.material]
          : [];
      for (const mat of matList) {
        if (mat) fn(obj, mat);
      }
    });
  }

  function restoreOriginalMaterialColors() {
    if (!currentModel || !currentModel.userData || !currentModel.userData.isGlbWrapper) return;
    forEachModelMaterial(currentModel, (_obj, mat) => {
      if (mat.color && mat.userData && mat.userData.origColor) {
        mat.color.copy(mat.userData.origColor);
      }
    });
  }

  function applyTeamPreviewToCurrent() {
    if (previewSuspended) return;
    if (!currentModel || !currentModel.userData || !currentModel.userData.isGlbWrapper) return;
    const rawHex = typeof teamPreview.teamColor === 'string' ? teamPreview.teamColor.trim() : '';
    const hasValidColor = PREVIEW_HEX_RE.test(rawHex);
    const shouldTint = Boolean(teamPreview.enabled && hasValidColor);
    const tintColor = shouldTint ? new THREE.Color(rawHex) : null;
    const mode = teamPreview.splitMode || 'off';
    const scratch = new THREE.Color();

    forEachModelMaterial(currentModel, (obj, mat) => {
      if (!mat.color) return;
      if (!mat.userData) mat.userData = {};
      if (!mat.userData.origColor) {
        mat.userData.origColor = mat.color.clone();
      }
      const orig = mat.userData.origColor;
      if (!shouldTint) {
        mat.color.copy(orig);
        return;
      }
      if (mode === 'material' && obj.userData && obj.userData.materialRole === 'trim') {
        mat.color.copy(orig);
        return;
      }
      scratch.copy(orig);
      if (mode === 'grayscale' || mode === 'material') {
        const lum = 0.2126 * scratch.r + 0.7152 * scratch.g + 0.0722 * scratch.b;
        scratch.setRGB(lum, lum, lum);
      }
      scratch.multiply(tintColor);
      mat.color.copy(scratch);
    });
  }

  function setTeamPreview(next) {
    if (!next || typeof next !== 'object') return;
    teamPreview = {
      enabled: Boolean(next.enabled),
      teamColor: typeof next.teamColor === 'string' ? next.teamColor.trim() : null,
      splitMode: next.splitMode === 'grayscale' || next.splitMode === 'material' ? next.splitMode : 'off',
    };
    applyTeamPreviewToCurrent();
    renderOnce();
  }

  function inspectMeshRoles(root) {
    const captureApi = window.TankMechEditor && window.TankMechEditor.capture;
    const materialRoles = new Map();
    let teamCount = 0;
    let trimCount = 0;
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      const isArray = Array.isArray(obj.material);
      const firstMat = isArray ? obj.material[0] : obj.material;
      const materialName = firstMat && typeof firstMat.name === 'string' ? firstMat.name : '';
      const meshName = typeof obj.name === 'string' ? obj.name : '';
      const hasEmissive = Boolean(
        firstMat &&
        firstMat.emissive &&
        (firstMat.emissive.r > 0.02 || firstMat.emissive.g > 0.02 || firstMat.emissive.b > 0.02) &&
        (firstMat.emissiveIntensity === undefined || firstMat.emissiveIntensity > 0)
      ) || Boolean(firstMat && firstMat.emissiveMap);
      const isTransparent = Boolean(
        firstMat && (firstMat.transparent || (typeof firstMat.opacity === 'number' && firstMat.opacity < 0.99))
      );
      const role = captureApi && typeof captureApi.classifyMaterialRole === 'function'
        ? captureApi.classifyMaterialRole({ materialName, meshName, hasEmissive, isTransparent })
        : 'team';

      // Avoid mutating a shared THREE.Material instance across meshes with different roles
      if (isArray) {
        const nextMats = obj.material.slice();
        let cloned = false;
        for (let i = 0; i < nextMats.length; i++) {
          const mat = nextMats[i];
          if (!mat) continue;
          const prevRole = materialRoles.get(mat);
          if (prevRole !== undefined && prevRole !== role && typeof mat.clone === 'function') {
            const copy = mat.clone();
            nextMats[i] = copy;
            materialRoles.set(copy, role);
            cloned = true;
          } else if (prevRole === undefined) {
            materialRoles.set(mat, role);
          }
        }
        if (cloned) obj.material = nextMats;
      } else if (obj.material) {
        const prevRole = materialRoles.get(obj.material);
        if (prevRole !== undefined && prevRole !== role && typeof obj.material.clone === 'function') {
          const copy = obj.material.clone();
          obj.material = copy;
          materialRoles.set(copy, role);
        } else if (prevRole === undefined) {
          materialRoles.set(obj.material, role);
        }
      }

      if (!obj.userData) obj.userData = {};
      obj.userData.materialRole = role;
      if (role === 'trim') {
        trimCount++;
      } else {
        teamCount++;
      }
    });
    return { teamCount, trimCount };
  }

  function getCameraState() {
    return {
      cameraPreset: currentPreset,
      cameraPos: [activeCam.position.x, activeCam.position.y, activeCam.position.z],
      cameraTarget: [controls.target.x, controls.target.y, controls.target.z],
      cameraZoom: activeCam === orthoCam ? activeCam.zoom : 1,
    };
  }

  controls.addEventListener('end', () => {
    if (onCameraChange) {
      onCameraChange(getCameraState());
    }
  });

  function applyModelTransformToCurrent() {
    if (!currentModel || !currentModel.userData || !currentModel.userData.isGlbWrapper) return;
    currentModel.rotation.y = (modelTransform.modelYawDeg * Math.PI) / 180;
    currentModel.position.set(
      modelTransform.modelOffset[0],
      modelTransform.modelOffset[1],
      modelTransform.modelOffset[2]
    );
    currentModel.scale.setScalar(modelTransform.modelScale);
  }

  function setModelTransform(next) {
    if (!next || typeof next !== 'object') return;
    const yaw = typeof next.modelYawDeg === 'number' && Number.isFinite(next.modelYawDeg)
      ? next.modelYawDeg
      : 0;
    const offset = Array.isArray(next.modelOffset) && next.modelOffset.length === 3
      ? [
          Number.isFinite(next.modelOffset[0]) ? next.modelOffset[0] : 0,
          Number.isFinite(next.modelOffset[1]) ? next.modelOffset[1] : 0,
          Number.isFinite(next.modelOffset[2]) ? next.modelOffset[2] : 0,
        ]
      : [0, 0, 0];
    const scale = typeof next.modelScale === 'number' && Number.isFinite(next.modelScale)
      ? Math.max(0.1, Math.min(5, next.modelScale))
      : 1;
    modelTransform = {
      modelYawDeg: yaw,
      modelOffset: offset,
      modelScale: scale,
    };
    applyModelTransformToCurrent();
    renderOnce();
  }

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
    activeCam.zoom = 1;
    activeCam.updateProjectionMatrix();
    controls.target.copy(target);
    controls.enableRotate = currentPreset !== 'top';
    controls.update();
    activeCam.lookAt(target);
    renderOnce();
  }

  function applyCameraState(view3d) {
    if (!view3d || typeof view3d !== 'object') return;
    setCameraPreset(view3d.cameraPreset);
    if (
      Array.isArray(view3d.cameraPos) &&
      view3d.cameraPos.length === 3 &&
      Number.isFinite(view3d.cameraPos[0]) &&
      Number.isFinite(view3d.cameraPos[1]) &&
      Number.isFinite(view3d.cameraPos[2])
    ) {
      activeCam.position.set(view3d.cameraPos[0], view3d.cameraPos[1], view3d.cameraPos[2]);
    }
    if (
      Array.isArray(view3d.cameraTarget) &&
      view3d.cameraTarget.length === 3 &&
      Number.isFinite(view3d.cameraTarget[0]) &&
      Number.isFinite(view3d.cameraTarget[1]) &&
      Number.isFinite(view3d.cameraTarget[2])
    ) {
      controls.target.set(view3d.cameraTarget[0], view3d.cameraTarget[1], view3d.cameraTarget[2]);
    }
    if (typeof view3d.cameraZoom === 'number' && Number.isFinite(view3d.cameraZoom) && view3d.cameraZoom > 0) {
      activeCam.zoom = activeCam === orthoCam ? view3d.cameraZoom : 1;
    }
    activeCam.updateProjectionMatrix();
    controls.update();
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
            wrapper.userData.isGlbWrapper = true;
            wrapper.add(root);
            const materialSummary = inspectMeshRoles(root);
            currentModel = wrapper;
            applyModelTransformToCurrent();
            applyTeamPreviewToCurrent();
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
              materialSummary,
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

  function captureToPixels(gridSize, options) {
    const captureApi = window.TankMechEditor && window.TankMechEditor.capture;
    if (!captureApi || typeof captureApi.downsampleRgbaToPixels !== 'function') {
      throw new Error('capture module is not loaded');
    }

    const size = Number.isInteger(gridSize) && gridSize > 0 ? gridSize : 16;
    const opts = options && typeof options === 'object' ? options : {};
    const requestedFactor = Number(opts.supersample);
    const factor = captureApi.SUPERSAMPLE_OPTIONS.includes(requestedFactor)
      ? requestedFactor
      : captureApi.DEFAULT_SUPERSAMPLE;
    const alphaThreshold = typeof opts.alphaThreshold === 'number' && Number.isFinite(opts.alphaThreshold)
      ? Math.min(255, Math.max(1, Math.round(opts.alphaThreshold)))
      : captureApi.DEFAULT_ALPHA_THRESHOLD;
    const captureSize = Math.min(1024, Math.max(size, size * factor));

    const prevGridVisible = gridHelper.visible;
    const prevPixelRatio = renderer.getPixelRatio();
    const prevSize = new THREE.Vector2();
    renderer.getSize(prevSize);
    const prevOrtho = {
      left: orthoCam.left,
      right: orthoCam.right,
      top: orthoCam.top,
      bottom: orthoCam.bottom,
    };
    const prevPerspAspect = perspCam.aspect;

    let pixels = new Map();
    const wasSuspended = previewSuspended;
    try {
      previewSuspended = true;
      restoreOriginalMaterialColors();
      gridHelper.visible = false;
      renderer.setPixelRatio(1);
      renderer.setSize(captureSize, captureSize, false);

      orthoCam.left = -orthoFrustum;
      orthoCam.right = orthoFrustum;
      orthoCam.top = orthoFrustum;
      orthoCam.bottom = -orthoFrustum;
      orthoCam.updateProjectionMatrix();

      perspCam.aspect = 1;
      perspCam.updateProjectionMatrix();

      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(scene, activeCam);

      const glCanvas = renderer.domElement;
      const off = document.createElement('canvas');
      off.width = captureSize;
      off.height = captureSize;
      const ctx = off.getContext('2d');

      if (ctx && glCanvas.width > 0 && glCanvas.height > 0) {
        ctx.clearRect(0, 0, captureSize, captureSize);
        ctx.drawImage(glCanvas, 0, 0, captureSize, captureSize);
        const data = ctx.getImageData(0, 0, captureSize, captureSize).data;
        pixels = captureApi.downsampleRgbaToPixels(data, captureSize, captureSize, size, {
          alphaThreshold,
        });
      }
    } finally {
      gridHelper.visible = prevGridVisible;
      renderer.setPixelRatio(prevPixelRatio);
      if (prevSize.x > 0 && prevSize.y > 0) {
        renderer.setSize(prevSize.x, prevSize.y, false);
      }
      orthoCam.left = prevOrtho.left;
      orthoCam.right = prevOrtho.right;
      orthoCam.top = prevOrtho.top;
      orthoCam.bottom = prevOrtho.bottom;
      orthoCam.updateProjectionMatrix();

      perspCam.aspect = prevPerspAspect;
      perspCam.updateProjectionMatrix();

      previewSuspended = wasSuspended;
      applyTeamPreviewToCurrent();
      renderOnce();
    }

    return pixels;
  }

  function captureSplitToPixels(gridSize, options) {
    const captureApi = window.TankMechEditor && window.TankMechEditor.capture;
    if (!captureApi || typeof captureApi.downsampleRgbaToPixels !== 'function') {
      throw new Error('capture module is not loaded');
    }

    const opts = options && typeof options === 'object' ? options : {};
    const mode = opts.teamSplitMode === 'grayscale' || opts.teamSplitMode === 'material'
      ? opts.teamSplitMode
      : 'off';

    if (mode === 'off') {
      return { body: captureToPixels(gridSize, opts), trim: null };
    }
    if (mode === 'grayscale' || !currentModel || !currentModel.userData || !currentModel.userData.isGlbWrapper) {
      return { body: captureApi.grayscalePixels(captureToPixels(gridSize, opts)), trim: null };
    }

    const teamMeshes = [];
    const trimMeshes = [];
    const savedState = [];
    currentModel.traverse((obj) => {
      if (!obj.isMesh) return;
      savedState.push({ obj, visible: obj.visible, material: obj.material });
      if (obj.userData && obj.userData.materialRole === 'trim') {
        trimMeshes.push(obj);
      } else {
        teamMeshes.push(obj);
      }
    });

    const holdoutMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true });
    let body = new Map();
    let trim = new Map();
    const wasSuspended = previewSuspended;
    try {
      previewSuspended = true;
      restoreOriginalMaterialColors();

      // Pass 1 (Body): hide trim meshes, capture team meshes as grayscale
      for (const mesh of trimMeshes) mesh.visible = false;
      for (const mesh of teamMeshes) mesh.visible = true;
      body = captureApi.grayscalePixels(captureToPixels(gridSize, opts));

      // Pass 2 (Trim): render trim in full color occluded by team Z-buffer holdout
      if (trimMeshes.length > 0 && !opts.skipTrim) {
        for (const mesh of trimMeshes) mesh.visible = true;
        for (const mesh of teamMeshes) {
          mesh.visible = true;
          mesh.material = holdoutMat;
        }
        trim = captureToPixels(gridSize, opts);
      } else if (opts.skipTrim) {
        trim = null;
      }
    } finally {
      for (const entry of savedState) {
        entry.obj.visible = entry.visible;
        entry.obj.material = entry.material;
      }
      holdoutMat.dispose();
      previewSuspended = wasSuspended;
      applyTeamPreviewToCurrent();
      renderOnce();
    }

    return { body, trim };
  }

  function captureClipToFrames(clipIndex, frameCount, gridSize, options) {
    const count = Math.max(1, Math.min(24, Math.floor(Number(frameCount) || 1)));
    const frames = [];
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : i / count;
      setGlbClip(clipIndex, t);
      frames.push(captureToPixels(gridSize, options));
    }
    return frames;
  }

  function captureClipSplitToFrames(clipIndex, frameCount, gridSize, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const mode = opts.teamSplitMode === 'grayscale' || opts.teamSplitMode === 'material'
      ? opts.teamSplitMode
      : 'off';
    const count = Math.max(1, Math.min(24, Math.floor(Number(frameCount) || 1)));
    const frames = [];
    let trim = null;

    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : i / count;
      setGlbClip(clipIndex, t);
      const splitOpts = mode === 'material' && i > 0 ? { ...opts, skipTrim: true } : opts;
      const res = captureSplitToPixels(gridSize, splitOpts);
      frames.push(res.body);
      if (i === 0 && mode === 'material' && res.trim !== null) {
        trim = res.trim;
      }
    }

    return { frames, trim };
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
    getCameraState,
    applyCameraState,
    setModelTransform,
    setTeamPreview,
    showUnitVoxels,
    loadGlb,
    setGlbClip,
    captureToPixels,
    captureSplitToPixels,
    captureClipToFrames,
    captureClipSplitToFrames,
    setActive,
  };
}

window.TankMechEditor = window.TankMechEditor || {};
window.TankMechEditor.viewport3d = { createViewport3D };
window.dispatchEvent(new CustomEvent('tankmech:viewport3d-ready'));
