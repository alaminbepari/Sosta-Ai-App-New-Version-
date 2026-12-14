import React, { useEffect, useRef, useState } from 'react';
import { AbsoluteFill } from 'remotion';
import * as THREE from 'three';
import type { FacetalkThreeShape } from '../../../shared/facetalk';

export interface Hybrid3DStageProps {
  frame: number;
  fps: number;
  progress: number;
  enterSpring: number;
  accentColor: string;
  headline: string;
  subline?: string;
  metricBadge?: string;
  threeShape?: FacetalkThreeShape;
  chartData?: Array<{ label: string; value: number }>;
  bulletPoints?: string[];
  fontFamily?: string;
  isPortrait: boolean;
  scale: number;
  width: number;
  height: number;
}

function checkWebGLSupport(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

export const Hybrid3DStage: React.FC<Hybrid3DStageProps> = ({
  frame,
  progress,
  enterSpring,
  accentColor,
  headline,
  subline,
  metricBadge,
  threeShape = 'crystal',
  chartData,
  bulletPoints,
  fontFamily,
  isPortrait,
  scale,
  width,
  height,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [webglFailed, setWebglFailed] = useState<boolean>(() => !checkWebGLSupport());

  const threeRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    heroGroup: THREE.Group;
    leftArm?: THREE.Mesh;
    rightArm?: THREE.Mesh;
    flame?: THREE.Mesh;
    ringMesh: THREE.Mesh;
    stars: THREE.Points;
    pillars: THREE.Mesh[];
  } | null>(null);

  useEffect(() => {
    if (webglFailed) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    try {
      const renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      renderer.setSize(width, height, false);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(45, width / Math.max(1, height), 0.1, 100);
      camera.position.set(0, 1.1, 6.8);

      const ambient = new THREE.AmbientLight(0xffffff, 0.8);
      scene.add(ambient);

      const keyLight = new THREE.DirectionalLight(0xffffff, 2.0);
      keyLight.position.set(4, 6, 5);
      scene.add(keyLight);

      const accentLight = new THREE.PointLight(new THREE.Color(accentColor), 5.0, 24);
      accentLight.position.set(-3, 2.5, 3.5);
      scene.add(accentLight);

      // 3D Starfield / Particle Cloud
      const starGeo = new THREE.BufferGeometry();
      const starCount = 120;
      const positions = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i++) {
        positions[i * 3] = (((i * 73) % 100) / 100 - 0.5) * 14;
        positions[i * 3 + 1] = (((i * 37) % 100) / 100 - 0.5) * 10;
        positions[i * 3 + 2] = -(((i * 19) % 100) / 100) * 10;
      }
      starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const starMat = new THREE.PointsMaterial({
        color: new THREE.Color(accentColor),
        size: 0.09,
        transparent: true,
        opacity: 0.75,
      });
      const stars = new THREE.Points(starGeo, starMat);
      scene.add(stars);

      // Dynamic Topic-Matched 3D Model Group
      const heroGroup = new THREE.Group();
      heroGroup.position.set(isPortrait ? 0 : -2.1, isPortrait ? 1.3 : 0.15, 0);

      const accentMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(accentColor),
        roughness: 0.22,
        metalness: 0.72,
      });
      const darkMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        roughness: 0.35,
        metalness: 0.65,
      });
      const lightMat = new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        roughness: 0.25,
        metalness: 0.3,
      });
      const skinMat = new THREE.MeshStandardMaterial({
        color: 0xf6c9a5,
        roughness: 0.45,
        metalness: 0.1,
      });
      const goldMat = new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        roughness: 0.18,
        metalness: 0.88,
      });

      let leftArm: THREE.Mesh | undefined;
      let rightArm: THREE.Mesh | undefined;
      let flame: THREE.Mesh | undefined;

      if (threeShape === 'workflow-pipeline') {
        // 3D Connected Automation / Workflow Nodes + Glowing Energy Beam
        const beam = new THREE.Mesh(
          new THREE.CylinderGeometry(0.05, 0.05, 2.7, 12),
          new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: new THREE.Color(accentColor), emissiveIntensity: 0.7 })
        );
        beam.rotation.z = Math.PI / 2;
        heroGroup.add(beam);

        [-1.25, 0, 1.25].forEach((nx, i) => {
          const node = new THREE.Mesh(
            new THREE.OctahedronGeometry(i === 1 ? 0.44 : 0.34, 1),
            i === 1 ? goldMat : accentMat
          );
          node.position.set(nx, 0, 0);
          const halo = new THREE.Mesh(
            new THREE.TorusGeometry(0.52, 0.025, 10, 32),
            lightMat
          );
          halo.position.set(nx, 0, 0);
          heroGroup.add(node, halo);
        });
      } else if (threeShape === '3d-ui-showcase') {
        // 3D Floating Glass Dashboard & Layered UI Cards
        const board = new THREE.Mesh(new THREE.BoxGeometry(2.35, 1.48, 0.1), darkMat);
        const screen = new THREE.Mesh(
          new THREE.BoxGeometry(2.2, 1.32, 0.12),
          new THREE.MeshStandardMaterial({
            color: 0x0f172a,
            emissive: new THREE.Color(accentColor),
            emissiveIntensity: 0.22,
            roughness: 0.15,
          })
        );
        const topBar = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.18, 0.14), accentMat);
        topBar.position.set(0, 0.46, 0.02);
        const cardL = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.72, 0.16), lightMat);
        cardL.position.set(-0.52, -0.14, 0.14);
        const cardR = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.72, 0.16), goldMat);
        cardR.position.set(0.52, -0.14, 0.2);
        heroGroup.add(board, screen, topBar, cardL, cardR);
        heroGroup.rotation.x = -0.12;
        heroGroup.rotation.y = 0.24;
      } else if (threeShape === '3d-character') {
        // Stylized 3D Character (Head, Eyes, Torso, Animated Arms, Legs)
        const head = new THREE.Mesh(new THREE.SphereGeometry(0.54, 24, 24), skinMat);
        head.position.y = 0.92;
        heroGroup.add(head);

        const cap = new THREE.Mesh(new THREE.SphereGeometry(0.56, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.52), accentMat);
        cap.position.y = 0.96;
        heroGroup.add(cap);

        const eyeGeo = new THREE.SphereGeometry(0.08, 12, 12);
        const eyeL = new THREE.Mesh(eyeGeo, darkMat);
        eyeL.position.set(-0.18, 0.96, 0.48);
        const eyeR = new THREE.Mesh(eyeGeo, darkMat);
        eyeR.position.set(0.18, 0.96, 0.48);
        heroGroup.add(eyeL, eyeR);

        const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.44, 0.95, 20), accentMat);
        torso.position.y = 0.02;
        heroGroup.add(torso);

        const armGeo = new THREE.CylinderGeometry(0.11, 0.1, 0.72, 12);
        leftArm = new THREE.Mesh(armGeo, accentMat);
        leftArm.position.set(-0.56, 0.1, 0);
        rightArm = new THREE.Mesh(armGeo, accentMat);
        rightArm.position.set(0.56, 0.1, 0);
        heroGroup.add(leftArm, rightArm);

        const legGeo = new THREE.CylinderGeometry(0.13, 0.11, 0.68, 12);
        const legL = new THREE.Mesh(legGeo, darkMat);
        legL.position.set(-0.2, -0.76, 0);
        const legR = new THREE.Mesh(legGeo, darkMat);
        legR.position.set(0.2, -0.76, 0);
        heroGroup.add(legL, legR);
      } else if (threeShape === 'rocket') {
        const body = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 1.55, 24), lightMat);
        heroGroup.add(body);
        const nose = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.72, 24), accentMat);
        nose.position.y = 1.13;
        heroGroup.add(nose);
        const windowMesh = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 16), new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0284c7, roughness: 0.15 }));
        windowMesh.position.set(0, 0.25, 0.38);
        heroGroup.add(windowMesh);
        for (let f = 0; f < 3; f++) {
          const fin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.52, 0.45), accentMat);
          const ang = (f * Math.PI * 2) / 3;
          fin.position.set(Math.sin(ang) * 0.48, -0.58, Math.cos(ang) * 0.48);
          fin.rotation.y = ang;
          heroGroup.add(fin);
        }
        flame = new THREE.Mesh(
          new THREE.ConeGeometry(0.28, 0.72, 16),
          new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xea580c })
        );
        flame.rotation.x = Math.PI;
        flame.position.y = -1.12;
        heroGroup.add(flame);
        heroGroup.rotation.z = -0.22;
      } else if (threeShape === 'smartphone') {
        const frameMesh = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.1, 0.14), darkMat);
        const screenMesh = new THREE.Mesh(
          new THREE.BoxGeometry(1.0, 1.88, 0.16),
          new THREE.MeshStandardMaterial({ color: new THREE.Color(accentColor), emissive: new THREE.Color(accentColor), emissiveIntensity: 0.35, roughness: 0.15 })
        );
        heroGroup.add(frameMesh, screenMesh);
      } else if (threeShape === 'globe') {
        const earth = new THREE.Mesh(
          new THREE.SphereGeometry(1.08, 28, 28),
          new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.35, metalness: 0.35 })
        );
        const grid = new THREE.Mesh(
          new THREE.SphereGeometry(1.12, 16, 16),
          new THREE.MeshStandardMaterial({ color: new THREE.Color(accentColor), wireframe: true })
        );
        heroGroup.add(earth, grid);
      } else if (threeShape === 'trophy') {
        const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.36, 1.0, 24), goldMat);
        cup.position.y = 0.45;
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.55, 16), goldMat);
        stem.position.y = -0.32;
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.62, 0.26, 20), darkMat);
        base.position.y = -0.72;
        heroGroup.add(cup, stem, base);
      } else {
        const geo =
          threeShape === 'cyber-cube'
            ? new THREE.BoxGeometry(1.45, 1.45, 1.45)
            : threeShape === 'orbit-rings'
            ? new THREE.TorusKnotGeometry(0.82, 0.24, 72, 16)
            : threeShape === 'nebula-sphere'
            ? new THREE.SphereGeometry(1.12, 24, 24)
            : new THREE.OctahedronGeometry(1.18, 0);
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(accentColor),
          roughness: 0.22,
          metalness: 0.78,
          wireframe: threeShape === 'nebula-sphere',
        });
        heroGroup.add(new THREE.Mesh(geo, mat));
      }

      scene.add(heroGroup);

      // Grounded Studio Pedestal Ring
      const ringGeo = new THREE.TorusGeometry(1.55, 0.04, 16, 64);
      const ringMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.2,
        metalness: 0.85,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.position.set(heroGroup.position.x, heroGroup.position.y - 1.15, heroGroup.position.z);
      ringMesh.rotation.x = Math.PI / 2;
      scene.add(ringMesh);

      const pillars: THREE.Mesh[] = [];
      const pillarSource =
        chartData && chartData.length > 0
          ? chartData.slice(0, 4)
          : threeShape === 'data-pillars'
          ? [
              { label: '1', value: 45 },
              { label: '2', value: 70 },
              { label: '3', value: 95 },
            ]
          : [];

      pillarSource.forEach((pt, idx) => {
        const h = Math.max(0.45, (Math.min(100, pt.value) / 100) * 2.1);
        const geo = new THREE.BoxGeometry(0.45, h, 0.45);
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(accentColor),
          roughness: 0.28,
          metalness: 0.6,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(-0.9 + idx * 0.65, -1.4 + h / 2, -1.2);
        scene.add(mesh);
        pillars.push(mesh);
      });

      threeRef.current = {
        renderer,
        scene,
        camera,
        heroGroup,
        leftArm,
        rightArm,
        flame,
        ringMesh,
        stars,
        pillars,
      };

      return () => {
        starGeo.dispose();
        starMat.dispose();
        heroGroup.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose();
            if (Array.isArray(obj.material)) {
              obj.material.forEach((m) => m.dispose());
            } else {
              obj.material.dispose();
            }
          }
        });
        ringGeo.dispose();
        ringMat.dispose();
        pillars.forEach((p) => {
          p.geometry.dispose();
          (p.material as THREE.Material).dispose();
        });
        renderer.dispose();
        threeRef.current = null;
      };
    } catch {
      setWebglFailed(true);
    }
  }, [webglFailed, width, height, accentColor, isPortrait, chartData, threeShape]);

  useEffect(() => {
    const ctx = threeRef.current;
    if (!ctx || webglFailed) return;
    try {
      const t = frame * 0.04;
      ctx.camera.position.x = Math.sin(progress * Math.PI * 1.4) * 1.1;
      ctx.camera.position.y = 0.9 + Math.cos(progress * Math.PI) * 0.35;
      ctx.camera.position.z = 6.8 - progress * 0.9;
      ctx.camera.lookAt(0, 0, 0);

      ctx.stars.rotation.y = t * 0.12;
      ctx.heroGroup.rotation.y =
        threeShape === '3d-character' ? Math.sin(t * 0.9) * 0.45 : t * 1.05;
      ctx.heroGroup.position.y = (isPortrait ? 1.3 : 0.15) + Math.sin(t * 1.6) * 0.08;
      ctx.heroGroup.scale.setScalar(0.78 + enterSpring * 0.22);

      if (ctx.leftArm && ctx.rightArm) {
        ctx.leftArm.rotation.z = 0.25 + Math.sin(t * 3.0) * 0.32;
        ctx.rightArm.rotation.z = -0.35 - Math.cos(t * 3.0) * 0.36;
      }
      if (ctx.flame) {
        ctx.flame.scale.y = 0.85 + Math.abs(Math.sin(t * 8.0)) * 0.45;
      }

      ctx.ringMesh.rotation.z = t * 0.9;
      ctx.ringMesh.scale.setScalar(0.78 + enterSpring * 0.22);

      ctx.pillars.forEach((p, idx) => {
        p.scale.y = Math.max(0.05, enterSpring);
        p.rotation.y = t * 0.4 + idx * 0.2;
      });

      ctx.renderer.render(ctx.scene, ctx.camera);
    } catch {
      setWebglFailed(true);
    }
  }, [frame, progress, enterSpring, webglFailed]);

  const cardTiltY = Math.sin(progress * Math.PI * 2) * 5;
  const cardTiltX = 3 - enterSpring * 3;

  return (
    <AbsoluteFill style={{ perspective: '1200px', overflow: 'hidden' }}>
      {!webglFailed ? (
        <canvas
          ref={canvasRef}
          width={width}
          height={height}
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            pointerEvents: 'none',
          }}
        />
      ) : (
        <AbsoluteFill
          style={{
            perspective: '1100px',
            transformStyle: 'preserve-3d',
            pointerEvents: 'none',
          }}
        >
          <div
            style={{
              position: 'absolute',
              left: '-20%',
              right: '-20%',
              bottom: '-18%',
              height: '62%',
              transform: `rotateX(68deg) translateY(${(frame * 1.4) % 48}px)`,
              backgroundImage: `linear-gradient(${accentColor}28 1px, transparent 1px), linear-gradient(90deg, ${accentColor}28 1px, transparent 1px)`,
              backgroundSize: `${Math.round(48 * scale)}px ${Math.round(48 * scale)}px`,
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: isPortrait ? '50%' : '22%',
              top: isPortrait ? '24%' : '50%',
              width: 140 * scale,
              height: 140 * scale,
              transform: `translate(-50%, -50%) rotateX(${frame * 1.2}deg) rotateY(${frame * 1.8}deg)`,
              borderRadius: 24 * scale,
              border: `2.5px solid ${accentColor}`,
              background: `linear-gradient(135deg, ${accentColor}33 0%, transparent 70%)`,
              boxShadow: `0 0 ${36 * scale}px ${accentColor}44`,
            }}
          />
        </AbsoluteFill>
      )}

      {/* Clean Non-Overlapping 3D Glass Card */}
      <AbsoluteFill
        style={{
          display: 'flex',
          alignItems: isPortrait ? 'center' : 'flex-end',
          justifyContent: isPortrait ? 'flex-end' : 'center',
          flexDirection: 'column',
          padding: `${40 * scale}px ${44 * scale}px ${(isPortrait ? 270 : 195) * scale}px`,
        }}
      >
        <div
          style={{
            maxWidth: (isPortrait ? 580 : 580) * scale,
            width: '100%',
            padding: `${20 * scale}px ${24 * scale}px`,
            borderRadius: 22 * scale,
            backgroundColor: 'rgba(15, 18, 28, 0.86)',
            backdropFilter: 'blur(16px)',
            border: `1.5px solid ${accentColor}77`,
            boxShadow: `0 ${20 * scale}px ${48 * scale}px rgba(0,0,0,0.6)`,
            fontFamily: fontFamily || 'inherit',
            transform: `perspective(1100px) rotateY(${cardTiltY}deg) rotateX(${cardTiltX}deg) scale(${
              0.92 + enterSpring * 0.08
            })`,
            opacity: enterSpring,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10 * scale,
              marginBottom: 8 * scale,
            }}
          >
            <span
              style={{
                padding: `${3 * scale}px ${10 * scale}px`,
                borderRadius: 99,
                backgroundColor: `${accentColor}26`,
                color: accentColor,
                fontSize: Math.round(11 * scale),
                fontWeight: 700,
                letterSpacing: '0.08em',
              }}
            >
              {subline || (threeShape === 'workflow-pipeline' ? 'WORKFLOW PIPELINE' : webglFailed ? 'CSS 3D ENGINE' : 'AE 3D ENGINE')}
            </span>
            {metricBadge && (
              <span
                style={{
                  fontSize: Math.round(20 * scale),
                  fontWeight: 900,
                  color: accentColor,
                }}
              >
                {metricBadge}
              </span>
            )}
          </div>

          <div
            style={{
              fontSize: Math.round((isPortrait ? 30 : 36) * scale),
              fontWeight: 800,
              color: '#FFFFFF',
              lineHeight: 1.2,
              fontFamily: fontFamily || 'inherit',
            }}
          >
            {headline}
          </div>

          {(bulletPoints && bulletPoints.length > 0
            ? bulletPoints.slice(0, 3)
            : threeShape === 'workflow-pipeline'
            ? ['1. Input', '2. AI Engine', '3. Output']
            : []
          ).length > 0 && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                gap: 8 * scale,
                marginTop: 12 * scale,
              }}
            >
              {(bulletPoints && bulletPoints.length > 0
                ? bulletPoints.slice(0, 3)
                : ['1. Input', '2. AI Engine', '3. Output']
              ).map((step, sIdx) => {
                const isActive = Math.floor(progress * 3) === sIdx;
                return (
                  <div
                    key={sIdx}
                    style={{
                      flex: '1 1 auto',
                      padding: `${7 * scale}px ${11 * scale}px`,
                      borderRadius: 10 * scale,
                      backgroundColor: isActive ? `${accentColor}33` : 'rgba(255,255,255,0.06)',
                      border: `1px solid ${isActive ? accentColor : 'rgba(255,255,255,0.14)'}`,
                      color: isActive ? '#FFFFFF' : '#CBD5E1',
                      fontSize: Math.round(13 * scale),
                      fontWeight: 700,
                      textAlign: 'center',
                    }}
                  >
                    {step}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};
