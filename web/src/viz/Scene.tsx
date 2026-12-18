import { OrbitControls } from '@react-three/drei';
import { Canvas, ThreeEvent, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import { signalMetrics } from '../core/signal';
import { probeAt, requestPlane } from '../ui/controller';
import { nearestTriangleVertex } from '../ui/probe';
import { useStore } from '../ui/store';
import { colorMapFor, displayScale, nodeScalarValues, sampleScalars, sceneScale, surfaceColorCoord, unitLabel, highlightColorsFor } from './valueMapping';
import { lutColor, normalizedPositive, normalizedSigned } from './colormaps';
import { bboxCenterSize, surfaceGeometry } from './geometry';
import { buildConformalElectrodeGeometry, electrodeThicknessMm } from './electrodeMesh';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';

function useClippingPlanes() {
  const display = useStore((s) => s.display);
  return useMemo(() => {
    const out: THREE.Plane[] = [];
    (['x', 'y', 'z'] as const).forEach((axis, ai) => {
      if (!display.slices[axis].enabled) return;
      const sign = display.sliceFlip ? 1 : -1;
      const n = [0, 0, 0];
      n[ai] = sign;
      out.push(new THREE.Plane(new THREE.Vector3(n[0], n[1], n[2]), -sign * display.slices[axis].offset));
    });
    return out;
  }, [display]);
}

function Surface({ indices, color, opacity, colored, onProbe }: { indices?: Uint32Array; color: string; opacity: number; colored?: boolean; onProbe?: boolean }) {
  const nodes = useStore((s) => s.model?.nodes);
  const clipping = useClippingPlanes();
  const geometry = useMemo(() => (nodes && indices ? surfaceGeometry(nodes.slice(), indices.slice()) : undefined), [nodes, indices]);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  const values = useStore((s) => s.result.nodeValues);
  const en = useStore((s) => s.result.surfaceEn);
  const montage = useStore((s) => s.montage);
  const display = useStore((s) => s.display);
  useEffect(() => {
    if (!geometry || !colored || !nodes || !values) return;
    const gmSigma = useStore.getState().model?.manifest.tissues.find((t) => t.role === 'gm')?.sigma ?? 0.33;
    const scalar = nodeScalarValues(values, en, nodes.length / 3, montage, display, gmSigma);
    const scale = displayScale(scalar, display);
    const cmap = colorMapFor(display.component);
    const arr = new Float32Array(nodes.length);
    for (let i = 0; i < nodes.length / 3; i++) {
      const x = display.component === 'dc_signed' ? normalizedSigned(scalar[i], scale) : normalizedPositive(scalar[i], scale);
      const c = lutColor(cmap, x);
      arr[i * 3] = c[0];
      arr[i * 3 + 1] = c[1];
      arr[i * 3 + 2] = c[2];
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    geometry.attributes.color.needsUpdate = true;
  }, [geometry, colored, nodes, values, en, montage, display]);
  if (!geometry || opacity <= 0) return null;
  const click = (e: ThreeEvent<MouseEvent>) => {
    if (!onProbe || e.delta > 4) return;
    if (clipping.some((pl) => pl.distanceToPoint(e.point) < 0)) return;
    e.stopPropagation();
    probeAt(e.point.x, e.point.y, e.point.z);
  };
  return (
    <mesh geometry={geometry} onClick={onProbe ? click : undefined} visible={opacity > 0} renderOrder={opacity < 0.99 ? 10 : 0} frustumCulled={false}>
      <meshStandardMaterial
        key={colored ? 'colored' : 'plain'}
        color={colored ? '#ffffff' : color}
        vertexColors={!!colored}
        transparent={opacity < 1}
        opacity={opacity}
        depthWrite={opacity >= 0.99}
        roughness={0.72}
        metalness={0.02}
        clippingPlanes={clipping}
        side={THREE.DoubleSide}
      />
    </mesh>
  );
}

function Electrode({ index }: { index: 0 | 1 }) {
  const model = useStore((s) => s.model);
  const montage = useStore((s) => s.montage);
  const skinSurface = useStore((s) => s.skinSurface);
  const clipping = useClippingPlanes();
  const spec = montage.electrodes[index];
  const lm = model?.manifest.landmarks.find((x) => x.name === spec.landmark);
  const conformal = useMemo(() => {
    if (!model?.nodes || !skinSurface || !lm) return null;
    return buildConformalElectrodeGeometry(model.nodes, skinSurface, lm.xyz, lm.normal, spec);
  }, [model?.nodes, skinSurface, lm, spec]);
  useEffect(() => () => conformal?.dispose(), [conformal]);
  const obj = useMemo(() => {
    if (!lm) return null;
    const n = new THREE.Vector3(...lm.normal).normalize();
    const ez = new THREE.Vector3(0, 0, 1);
    let v = ez.clone().sub(n.clone().multiplyScalar(ez.dot(n)));
    if (v.length() < 1e-3) v = new THREE.Vector3(0, 1, 0).sub(n.clone().multiplyScalar(new THREE.Vector3(0, 1, 0).dot(n)));
    v.normalize();
    const u = new THREE.Vector3().crossVectors(v, n).normalize();
    const m = new THREE.Matrix4().makeBasis(u, v, n);
    const q = new THREE.Quaternion().setFromRotationMatrix(m);
    const pos = new THREE.Vector3(...lm.xyz).add(n.clone().multiplyScalar(electrodeThicknessMm(spec.contact) / 2));
    return { q, pos, n };
  }, [lm, spec.contact]);
  if (!obj || !lm) return null;
  const hf = montage.mode === 'hf_trns';
  const anodeIndex = montage.polarity_swapped ? 1 : 0;
  const color = hf ? '#e58a22' : (index === anodeIndex ? '#c93b32' : '#2e67c8');
  if (conformal) {
    return (
      <mesh geometry={conformal}>
        <meshStandardMaterial color={color} roughness={0.45} metalness={0.02} clippingPlanes={clipping} side={THREE.DoubleSide} />
      </mesh>
    );
  }
  if (spec.shape === 'custom') return null;
  const rot = spec.rot_deg * Math.PI / 180;
  return (
    <group position={obj.pos} quaternion={obj.q}>
      <group rotation={[0, 0, rot]}>
        {spec.shape === 'circle' ? (
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[(spec.d_mm ?? 20) / 2, (spec.d_mm ?? 20) / 2, electrodeThicknessMm(spec.contact), 48]} />
            <meshStandardMaterial color={color} roughness={0.45} />
          </mesh>
        ) : (
          <mesh>
            <boxGeometry args={[spec.w_mm ?? 50, spec.h_mm ?? 50, electrodeThicknessMm(spec.contact)]} />
            <meshStandardMaterial color={color} roughness={0.45} />
          </mesh>
        )}
      </group>
    </group>
  );
}

function planeTexture(
  data: Float32Array,
  nu: number,
  nv: number,
  display: ReturnType<typeof useStore.getState>['display'],
  montage: ReturnType<typeof useStore.getState>['montage'],
  nodeValues: Float32Array | undefined,
) {
  const s = useStore.getState();
  const nodes = s.model?.nodes;
  if (!nodes || (!s.result.cortexSamples && !nodeValues)) return new THREE.DataTexture(new Uint8Array(4), 1, 1);
  const signed = display.component === 'dc_signed' || display.component === 'ac_normal';
  const planeDisplay = display.component === 'dc_signed' ? { ...display, component: 'dc_abs' as const } : display.component === 'ac_normal' ? { ...display, component: 'ac' as const } : display;
  const tissues = s.model?.manifest.tissues ?? [];
  const scale = sceneScale(s.result, nodes.length / 3, montage, planeDisplay, tissues) ?? 1;
  const cmap = signed ? 'mono' : colorMapFor(display.component);
  const jconv = display.quantity === 'J' && display.jUnit === 'mA_cm2' ? 0.1 : 1;
  const sigScale = display.component === 'ac' || display.component === 'ac_normal' ? planeAcScale(montage, display.acMetric) : Math.abs(planeDcScale(montage));
  const rgba = new Uint8Array(nu * nv * 4);
  for (let i = 0; i < nu * nv; i++) {
    const tissue = data[i * 4];
    const e = data[i * 4 + 2];
    const j = data[i * 4 + 3];
    if (!Number.isFinite(tissue) || !Number.isFinite(e)) {
      rgba[i * 4 + 3] = 0;
      continue;
    }
    // На плоском срезе нет однозначной нормали коры, поэтому даже в dc_signed здесь используется модуль.
    const q = (display.quantity === 'E' ? e : j) * sigScale * jconv;
    const x = normalizedPositive(q, scale);
    const c = lutColor(cmap, x);
    rgba[i * 4] = Math.round(c[0] * 255);
    rgba[i * 4 + 1] = Math.round(c[1] * 255);
    rgba[i * 4 + 2] = Math.round(c[2] * 255);
    rgba[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(rgba, nu, nv, THREE.RGBAFormat);
  tex.needsUpdate = true;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  return tex;
}

function planeDcScale(montage: ReturnType<typeof useStore.getState>['montage']): number {
  return signalMetrics(montage).scaleDc;
}

function planeAcScale(
  montage: ReturnType<typeof useStore.getState>['montage'],
  metric: 'rms' | 'peak' | 'p2p',
): number {
  return signalMetrics(montage).scaleAc[metric];
}

function SlicePlane({ axis }: { axis: 'x' | 'y' | 'z' }) {
  const display = useStore((s) => s.display);
  const bbox = useStore((s) => s.bbox);
  const planeData = useStore((s) => s.planeData);
  const montage = useStore((s) => s.montage);
  const nodeValues = useStore((s) => s.result.nodeValues);
  const cortexSamples = useStore((s) => s.result.cortexSamples);
  const result = useStore((s) => s.result);
  const sliceEnabled = display.slices[axis].enabled;
  const offset = display.slices[axis].offset;
  const key = `${axis}:${offset.toFixed(2)}`;
  useEffect(() => {
    if (sliceEnabled) requestPlane(axis);
  }, [sliceEnabled, offset, axis, result]);
  const data = planeData[key];
  const geom = useMemo(() => {
    const { center, size } = bboxCenterSize(bbox.min, bbox.max);
    const ai = { x: 0, y: 1, z: 2 }[axis];
    const pos = [...center] as [number, number, number];
    pos[ai] = offset;
    const dims: [number, number] = axis === 'x' ? [size[1], size[2]] : axis === 'y' ? [size[0], size[2]] : [size[0], size[1]];
    const u = axis === 'x' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const v = axis === 'z' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);
    const n = new THREE.Vector3().crossVectors(u, v);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, v, n));
    return { pos, dims, q };
  }, [axis, bbox, offset]);
  const texture = useMemo(() => (data && (cortexSamples || nodeValues) ? planeTexture(data, 192, 192, display, montage, nodeValues) : undefined), [data, display, montage, nodeValues, cortexSamples]);
  useEffect(() => () => texture?.dispose(), [texture]);
  if (!display.slices[axis].enabled || !texture) return null;
  return (
    <mesh position={geom.pos} quaternion={geom.q} onClick={(e) => { if (e.delta > 4) return; e.stopPropagation(); probeAt(e.point.x, e.point.y, e.point.z, { kind: 'slice' }); }}>
      <planeGeometry args={geom.dims} />
      <meshBasicMaterial map={texture} transparent alphaTest={0.01} side={THREE.DoubleSide} />
    </mesh>
  );
}


function smoothByOneRing(values: Float32Array, tris: Uint32Array, nverts: number) {
  // Построение списка соседей без лишних аллокаций по рёбрам треугольников.
  const adj: number[][] = Array.from({ length: nverts }, () => []);
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    adj[a].push(b, c); adj[b].push(a, c); adj[c].push(a, b);
  }
  const out = new Float32Array(nverts);
  for (let i = 0; i < nverts; i++) {
    let acc = 0, nc = 0;
    for (const j of adj[i]) if (Number.isFinite(values[j])) { acc += values[j]; nc++; }
    out[i] = Number.isFinite(values[i])
      ? 0.5 * values[i] + (nc ? 0.5 * acc / nc : 0)
      : NaN;
  }
  return out;
}

function SampledSurface({ verts, tris, refNormals, samples, stride, opacity, fallbackColor, probeTarget, renderOrder, visible = true, forcedScale, forceSigma, highlighted }: {
  verts: Float32Array; tris: Uint32Array; refNormals?: Float32Array; samples?: Float32Array; stride: 4 | 5; opacity: number; fallbackColor: string; probeTarget?: { kind: 'cortex'; hemisphere: 'L' | 'R' } | { kind: 'roi'; roiKey: string }; renderOrder?: number; visible?: boolean; forcedScale?: number; forceSigma?: number; highlighted?: boolean;
}) {
  const clipping = useClippingPlanes();
  const geometry = useMemo(() => surfaceGeometry(verts.slice(), tris.slice(), refNormals), [verts, tris, refNormals]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const montage = useStore((s) => s.montage);
  const display = useStore((s) => s.display);
  useEffect(() => {
    if (!samples) return;
    const tissues = useStore.getState().model?.manifest.tissues ?? [];
    let scalar = sampleScalars(samples, stride, montage, display, tissues, forceSigma);
    if (stride === 5 && display.smoothCortex) scalar = smoothByOneRing(scalar, tris, scalar.length);
    const scale = forcedScale ?? displayScale(scalar, display);
    const cmap = colorMapFor(display.component);
    const arr = new Float32Array(scalar.length * 3);
    for (let i = 0; i < scalar.length; i++) {
      const x = surfaceColorCoord(scalar[i], scale, display.component, stride === 5);
      const c = lutColor(cmap, x);
      arr[i * 3] = c[0]; arr[i * 3 + 1] = c[1]; arr[i * 3 + 2] = c[2];
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    geometry.attributes.color.needsUpdate = true;
  }, [geometry, samples, stride, montage, display, tris, forcedScale, forceSigma]);
  const click = (e: ThreeEvent<MouseEvent>) => {
    if (!probeTarget || e.delta > 4) return;
    if (clipping.some((pl) => pl.distanceToPoint(e.point) < 0)) return;
    e.stopPropagation();
    const p: [number, number, number] = [e.point.x, e.point.y, e.point.z];
    const vi = e.face ? nearestTriangleVertex(verts, e.face.a, e.face.b, e.face.c, p) : 0;
    probeAt(
      p[0],
      p[1],
      p[2],
      probeTarget.kind === 'cortex'
        ? { kind: 'cortex', hemisphere: probeTarget.hemisphere, vertexIndex: vi }
        : { kind: 'roi', roiKey: probeTarget.roiKey, vertexIndex: vi },
    );
  };
  if (!visible || opacity <= 0) return null;
  const order = renderOrder ?? (opacity < 0.99 ? 5 : 0);
  return (
    <mesh geometry={geometry} onClick={probeTarget ? click : undefined} visible={visible && opacity > 0} renderOrder={order} frustumCulled={false}>
      <meshStandardMaterial key={samples ? 'colored' : 'plain'} color={samples ? '#ffffff' : fallbackColor} vertexColors={!!samples} transparent={opacity < 1} opacity={opacity} depthWrite={opacity >= 0.99} roughness={0.68} metalness={0.02} emissive={highlighted ? highlightColorsFor(display.component).emissive : '#000000'} emissiveIntensity={highlighted ? 0.32 : 0} clippingPlanes={clipping} side={THREE.DoubleSide} />
    </mesh>
  );
}

function CortexAndRoi() {
  const model = useStore((s) => s.model);
  const result = useStore((s) => s.result);
  const montage = useStore((s) => s.montage);
  const display = useStore((s) => s.display);
  const roiVisible = useStore((s) => s.roiVisible);
  const cortexVisible = useStore((s) => s.cortexVisible);
  const hoveredRoiKey = useStore((s) => s.hoveredRoiKey);
  const selectedRoiKey = useStore((s) => s.selectedRoiKey);
  const highlightKey = hoveredRoiKey ?? selectedRoiKey;
  const cortexSplit = useMemo(() => {
    const verts = model?.cortexVertsRaw ?? model?.cortexVerts;
    if (!verts || !model?.cortexTris) return null;
    const left: number[] = [];
    const right: number[] = [];
    for (let t = 0; t < model.cortexTris.length; t += 3) {
      const a = model.cortexTris[t], b = model.cortexTris[t + 1], c = model.cortexTris[t + 2];
      const isLeft = model.cortexLeft ? model.cortexLeft[a] === 1 : (verts[a * 3] + verts[b * 3] + verts[c * 3]) / 3 < 0;
      (isLeft ? left : right).push(a, b, c);
    }
    return { leftTris: new Uint32Array(left), rightTris: new Uint32Array(right) };
  }, [model]);
  const cortexScale = useMemo(() => {
    if (!model?.manifest.tissues) return undefined;
    return sceneScale(result, model.nodes.length / 3, montage, display, model.manifest.tissues);
  }, [model, result, montage, display]);
  if (!model?.cortexVerts || !model.cortexTris || !cortexSplit) return null;
  const verts = model.cortexVertsRaw ?? model.cortexVerts;
  const gmSigma = model.manifest.tissues.find((t) => t.name === 'gm')?.sigma ?? 0.276;
  const wmSigma = model.manifest.tissues.find((t) => t.name === 'wm')?.sigma ?? 0.126;
  return (
    <>
      <SampledSurface verts={verts} tris={cortexSplit.leftTris} refNormals={model.cortexNormals} samples={result.cortexSamples} stride={5} opacity={display.cortexOpacity} fallbackColor="#b7b7c8" forcedScale={cortexScale} probeTarget={{ kind: 'cortex', hemisphere: 'L' }} visible={cortexVisible.left} />
      <SampledSurface verts={verts} tris={cortexSplit.rightTris} refNormals={model.cortexNormals} samples={result.cortexSamples} stride={5} opacity={display.cortexOpacity} fallbackColor="#b7b7c8" forcedScale={cortexScale} probeTarget={{ kind: 'cortex', hemisphere: 'R' }} visible={cortexVisible.right} />
      {Object.entries(model.roiSurfaces).map(([key, surf]) => {
        const roi = model.manifest.rois.find((r) => r.key === key);
        const visible = roiVisible[key] ?? true;
        if (!visible || !surf.verts.length || !surf.tris.length) return null;
        const samples = result.roiSamples?.[key];
        const stride = samples && samples.length === (surf.verts.length / 3) * 5 ? 5 as const : 4 as const;
        return <SampledSurface key={key} verts={surf.verts} tris={surf.tris} refNormals={surf.normals} samples={samples} stride={stride} opacity={1} renderOrder={1} fallbackColor={roi?.color ?? '#8fd0ff'} forcedScale={cortexScale} forceSigma={key === 'corpus_callosum' ? wmSigma : gmSigma} probeTarget={{ kind: 'roi', roiKey: key }} highlighted={highlightKey === key} />;
      })}
    </>
  );
}

function CortexRoiOverlay() {
  const model = useStore((s) => s.model);
  const display = useStore((s) => s.display);
  const cortexVisible = useStore((s) => s.cortexVisible);
  const hoveredRoiKey = useStore((s) => s.hoveredRoiKey);
  const selectedRoiKey = useStore((s) => s.selectedRoiKey);
  const clipping = useClippingPlanes();
  const highlightKey = hoveredRoiKey ?? selectedRoiKey;
  const geometry = useMemo(() => {
    if (!model?.cortexTris || !highlightKey || display.cortexOpacity <= 0) return undefined;
    const roi = model.manifest.rois.find((r) => r.key === highlightKey);
    if (!roi || (roi.group !== 'cortical' && roi.group !== 'functional')) return undefined;
    const hemiVisible = roi.hemisphere === 'L' ? cortexVisible.left : roi.hemisphere === 'R' ? cortexVisible.right : (cortexVisible.left || cortexVisible.right);
    if (!hemiVisible) return undefined;
    const labels = roi.group === 'functional' ? model.cortexFunctional : model.cortexRoi;
    const verts = model.cortexVertsRaw ?? model.cortexVerts;
    if (!labels || !verts) return undefined;
    const pick = (need: number) => {
      const out: number[] = [];
      for (let t = 0; t < model.cortexTris!.length; t += 3) {
        const a = model.cortexTris![t], b = model.cortexTris![t + 1], c = model.cortexTris![t + 2];
        const n = (labels[a] === roi.id ? 1 : 0) + (labels[b] === roi.id ? 1 : 0) + (labels[c] === roi.id ? 1 : 0);
        if (n >= need) out.push(a, b, c);
      }
      return out;
    };
    let idx = pick(2);
    if (!idx.length) idx = pick(1);
    if (!idx.length) return undefined;
    return surfaceGeometry(verts.slice(), new Uint32Array(idx), model.cortexNormals);
  }, [model, highlightKey, cortexVisible.left, cortexVisible.right, display.cortexOpacity]);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  if (!geometry) return null;
  const hl = highlightColorsFor(display.component);
  return (
    <mesh geometry={geometry} renderOrder={8} raycast={() => null} frustumCulled={false}>
      <meshStandardMaterial color={hl.color} emissive={hl.emissive} emissiveIntensity={0.35} transparent opacity={0.38} depthWrite={false} polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-2} clippingPlanes={clipping} side={THREE.DoubleSide} />
    </mesh>
  );
}


function ProbeMarker() {
  const probe = useStore((s) => s.probe);
  const component = useStore((s) => s.display.component);
  if (!probe || !Number.isFinite(probe.tissueId)) return null;
  return (
    <mesh position={probe.point} renderOrder={99}>
      <sphereGeometry args={[1.8, 16, 16]} />
      <meshBasicMaterial color={highlightColorsFor(component).marker} depthTest={false} />
    </mesh>
  );
}

function CameraSetter({ view }: { view: [number, number, number] | null }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as OrbitControlsImpl | null;
  useEffect(() => {
    if (!view) return;
    camera.position.set(view[0], view[1], view[2]);
    camera.lookAt(0, 0, 0);
    controls?.target.set(0, 0, 0);
    controls?.update();
  }, [view, camera, controls]);
  return null;
}

export function Scene({ view }: { view: [number, number, number] | null }) {
  const display = useStore((s) => s.display);
  const gmSurface = useStore((s) => s.gmSurface);
  const skinSurface = useStore((s) => s.skinSurface);
  const skinColor = useStore((s) => s.model?.manifest.tissues.find((t) => t.role === 'skin')?.color ?? '#c98f72');
  return (
    <Canvas camera={{ position: [-170, 230, 60], up: [0, 0, 1], fov: 45, near: 1, far: 1500 }} gl={{ localClippingEnabled: true, antialias: true }}>
      <color attach="background" args={['#111318']} />
      <ambientLight intensity={0.7} />
      <directionalLight position={[120, 80, 180]} intensity={0.6} />
      <directionalLight position={[-100, -80, -80]} intensity={0.35} />
      {display.skinOpacity > 0 && <Surface indices={skinSurface} color={skinColor} opacity={display.skinOpacity} />}
      {gmSurface ? <Surface indices={gmSurface} color="#b7b7c8" opacity={display.cortexOpacity} colored onProbe /> : <CortexAndRoi />}
      {!gmSurface && <CortexRoiOverlay />}
      <Electrode index={0} />
      <Electrode index={1} />
      <SlicePlane axis="x" />
      <SlicePlane axis="y" />
      <SlicePlane axis="z" />
      <ProbeMarker />
      <OrbitControls makeDefault enableDamping dampingFactor={0.08} />
      <CameraSetter view={view} />
    </Canvas>
  );
}

export { unitLabel };
