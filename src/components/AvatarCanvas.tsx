import React, { useEffect, useRef, useState, useCallback } from 'react';
import { SceneManager, type ScenePerformanceSnapshot } from '../services/SceneManager';
import { avatarService } from '../services/AvatarService';
import { PerformanceLab } from '../services/performance/PerformanceLab';
import { avatarDiagnostics } from '../services/avatar/AvatarDiagnostics';
import type { IAvatar, AvatarTransform, AvatarLoadProgress } from '../types/avatar';
import './AvatarCanvas.css';

export interface AvatarCanvasProps {
  modelUrl: string;
  transform?: AvatarTransform;
  onLoaded?: (avatar: IAvatar) => void;
  onError?: (error: Error) => void;
  onPerformanceMetrics?: (snapshot: ScenePerformanceSnapshot) => void;
  onPerformanceLabReady?: (lab: PerformanceLab | null) => void;
}

const isMissingDefaultModelError = (url: string, message: string): boolean => {
  if (url !== '/avatar.vrm') return false;
  return /404|not found|Unable to load VRM model/i.test(message);
};

export const AvatarCanvas: React.FC<AvatarCanvasProps> = ({
  modelUrl,
  transform,
  onLoaded,
  onError,
  onPerformanceMetrics,
  onPerformanceLabReady,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const sceneManagerRef = useRef<SceneManager | null>(null);
  const performanceLabRef = useRef<PerformanceLab | null>(null);
  const localObjectUrlRef = useRef<string | null>(null);

  const [localOverride, setLocalOverride] = useState<{ baseUrl: string; objectUrl: string } | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [progress, setProgress] = useState<number>(0);
  const [error, setError] = useState<string | null>(null);
  const [missingDefaultAvatar, setMissingDefaultAvatar] = useState<boolean>(false);
  const [retryCount, setRetryCount] = useState<number>(0);

  const activeModelUrl = localOverride?.baseUrl === modelUrl ? localOverride.objectUrl : modelUrl;

  const revokeLocalObjectUrl = useCallback(() => {
    if (localObjectUrlRef.current) {
      URL.revokeObjectURL(localObjectUrlRef.current);
      localObjectUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      revokeLocalObjectUrl();
    };
  }, [revokeLocalObjectUrl]);

  useEffect(() => {
    if (!containerRef.current) return;

    const sceneManager = new SceneManager({
      container: containerRef.current,
      backgroundColor: 0xf3f4f6,
    });
    const performanceLab = new PerformanceLab(sceneManager);
    performanceLabRef.current = performanceLab;
    sceneManagerRef.current = sceneManager;
    sceneManager.setPerformanceListener(onPerformanceMetrics ?? null);
    onPerformanceLabReady?.(performanceLab);

    return () => {
      performanceLab.dispose();
      sceneManager.setPerformanceListener(null);
      sceneManager.dispose();
      sceneManagerRef.current = null;
      performanceLabRef.current = null;
      onPerformanceLabReady?.(null);
    };
  }, [onPerformanceLabReady, onPerformanceMetrics]);

  const loadModel = useCallback(() => {
    const sceneManager = sceneManagerRef.current;
    if (!sceneManager) return;

    setLoading(true);
    setError(null);
    setMissingDefaultAvatar(false);
    setProgress(0);

    avatarService
      .loadAvatar(
        activeModelUrl,
        (progressInfo: AvatarLoadProgress) => {
          setProgress(progressInfo.progress);
        },
        transform
      )
      .then((avatar) => {
        try {
          if (sceneManagerRef.current) {
            sceneManagerRef.current.setAvatar(avatar);
          }
          setLoading(false);
          onLoaded?.(avatar);
        } catch (err) {
          const errorMsg = err instanceof Error ? err.message : 'Failed to attach the loaded avatar to the scene';
          console.error('[AvatarCanvas] Failed to attach avatar to scene:', err);
          avatarDiagnostics.fail(err);
          setError(errorMsg);
          setLoading(false);
          onError?.(err instanceof Error ? err : new Error(errorMsg));
        }
      })
      .catch((err: unknown) => {
        const errorMsg =
          err instanceof Error
            ? err.message
            : `Failed to load VRM model from "${activeModelUrl}"`;
        console.error('[AvatarCanvas] Avatar load failed:', err);
        avatarDiagnostics.fail(err);
        setMissingDefaultAvatar(isMissingDefaultModelError(activeModelUrl, errorMsg));
        setError(errorMsg);
        setLoading(false);
        onError?.(err instanceof Error ? err : new Error(errorMsg));
      });
  }, [activeModelUrl, transform, onLoaded, onError]);

  useEffect(() => {
    if (sceneManagerRef.current) {
      loadModel();
    }
  }, [loadModel, retryCount]);

  const handleRetry = () => {
    if (localOverride) {
      setLocalOverride(null);
      revokeLocalObjectUrl();
    }
    setRetryCount((prev) => prev + 1);
  };

  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    revokeLocalObjectUrl();
    const objectUrl = URL.createObjectURL(file);
    localObjectUrlRef.current = objectUrl;
    setLocalOverride({ baseUrl: modelUrl, objectUrl });
  };

  const progressPercent = Math.round(progress * 100);

  return (
    <div ref={containerRef} className="avatar-canvas-container">
      <input
        ref={fileInputRef}
        type="file"
        accept=".vrm,model/gltf-binary"
        className="avatar-file-input"
        onChange={handleFileChange}
        aria-label="Import local VRM avatar file"
      />

      {loading && !error && (
        <div className="avatar-overlay">
          <div className="avatar-card" role="status" aria-live="polite">
            <h3 className="avatar-loading-title">Loading Astheria...</h3>
            <div className="avatar-progress-bar-bg">
              <div
                className="avatar-progress-bar-fill"
                style={{ width: `${Math.max(progressPercent, 5)}%` }}
              />
            </div>
            <p className="avatar-progress-text">
              {progressPercent > 0 ? `${progressPercent}% loaded` : 'Preparing model...'}
            </p>
          </div>
        </div>
      )}

      {error && missingDefaultAvatar && (
        <div className="avatar-overlay">
          <div className="avatar-card import-card" role="status" aria-live="polite">
            <h3 className="avatar-loading-title">No Avatar Loaded Yet</h3>
            <p className="avatar-error-message">
              Astheria does not bundle a default VRM model. Load a local <code>.vrm</code> file
              you are authorized to use, place one at <code>public/avatar.vrm</code>, or pass{' '}
              <code>?model=&lt;url&gt;</code>.
            </p>
            <div className="avatar-card-actions">
              <button
                type="button"
                className="avatar-retry-btn"
                onClick={handleImportClick}
              >
                Load Local VRM
              </button>
              <button
                type="button"
                className="avatar-secondary-btn"
                onClick={handleRetry}
              >
                Retry Default
              </button>
            </div>
          </div>
        </div>
      )}

      {error && !missingDefaultAvatar && (
        <div className="avatar-overlay">
          <div className="avatar-card error-card" role="alert">
            <div className="avatar-error-icon">!</div>
            <h3 className="avatar-error-title">Unable to Load Avatar</h3>
            <p className="avatar-error-message">{error}</p>
            <div className="avatar-card-actions">
              <button
                type="button"
                className="avatar-retry-btn"
                onClick={handleImportClick}
              >
                Load Local VRM
              </button>
              <button
                type="button"
                className="avatar-secondary-btn"
                onClick={handleRetry}
              >
                Try Again
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
