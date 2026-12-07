import type { SceneType } from '@streamx/shared';

export interface CompositorSources {
  cameraVideo?: HTMLVideoElement | null;
  screenVideo?: HTMLVideoElement | null;
  mediaVideo?: HTMLVideoElement | null;
  mediaImage?: HTMLImageElement | null;
}

export interface CompositorOptions {
  width?: number;
  height?: number;
  fps?: number;
  brandTitle?: string;
}

/**
 * Persistent browser-side Canvas composition engine.
 * Combines multiple media sources into a single continuous MediaStream
 * so scene switching never interrupts the outbound IVS broadcast.
 */
export class CanvasCompositor {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private scene: SceneType = 'starting_soon';
  private sources: CompositorSources = {};
  private rafId: number | null = null;
  private outputStream: MediaStream | null = null;
  private width: number;
  private height: number;
  private fps: number;
  private brandTitle: string;

  constructor(options: CompositorOptions = {}) {
    this.width = options.width ?? 1280;
    this.height = options.height ?? 720;
    this.fps = options.fps ?? 30;
    this.brandTitle = options.brandTitle ?? 'StreamX Live Studio';

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.width;
    this.canvas.height = this.height;

    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to acquire 2D canvas context for compositor');
    }
    this.ctx = ctx;
  }

  /** Updates the title drawn on the "starting soon" scene (e.g. once the broadcast loads). */
  public setBrandTitle(title: string): void {
    this.brandTitle = title;
  }

  public getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  public getScene(): SceneType {
    return this.scene;
  }

  public setScene(scene: SceneType): void {
    this.scene = scene;
  }

  public updateSources(partial: Partial<CompositorSources>): void {
    this.sources = { ...this.sources, ...partial };
  }

  public start(): MediaStream {
    if (!this.rafId) {
      const renderLoop = () => {
        this.drawFrame();
        this.rafId = requestAnimationFrame(renderLoop);
      };
      this.rafId = requestAnimationFrame(renderLoop);
    }

    if (!this.outputStream && typeof this.canvas.captureStream === 'function') {
      this.outputStream = this.canvas.captureStream(this.fps);
    }
    return this.outputStream ?? new MediaStream();
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.outputStream) {
      this.outputStream.getTracks().forEach((t) => t.stop());
      this.outputStream = null;
    }
  }

  public drawFrame(): void {
    const { ctx, width, height } = this;
    ctx.fillStyle = '#090b10';
    ctx.fillRect(0, 0, width, height);

    switch (this.scene) {
      case 'camera':
        this.drawVideoOrPlaceholder(
          this.sources.cameraVideo,
          'Camera source not connected'
        );
        break;
      case 'presentation':
        this.drawVideoOrPlaceholder(
          this.sources.screenVideo,
          'Screen share not active'
        );
        break;
      case 'pip': {
        this.drawVideoOrPlaceholder(
          this.sources.screenVideo,
          'Screen share not active'
        );
        if (this.isVideoReady(this.sources.cameraVideo)) {
          const pipW = Math.round(width * 0.24);
          const pipH = Math.round(height * 0.24);
          const pad = 24;
          const x = width - pipW - pad;
          const y = height - pipH - pad;

          ctx.save();
          ctx.strokeStyle = '#3b82f6';
          ctx.lineWidth = 3;
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(x, y, pipW, pipH);
          ctx.drawImage(this.sources.cameraVideo!, x, y, pipW, pipH);
          ctx.strokeRect(x, y, pipW, pipH);
          ctx.restore();
        }
        break;
      }
      case 'media':
        if (this.isVideoReady(this.sources.mediaVideo)) {
          ctx.drawImage(this.sources.mediaVideo!, 0, 0, width, height);
        } else if (
          this.sources.mediaImage &&
          this.sources.mediaImage.complete &&
          this.sources.mediaImage.naturalWidth > 0
        ) {
          ctx.drawImage(this.sources.mediaImage, 0, 0, width, height);
        } else {
          this.drawPlaceholder('No uploaded video or image selected');
        }
        break;
      case 'starting_soon':
      default:
        this.drawStartingSoonSlate();
        break;
    }
  }

  private isVideoReady(video?: HTMLVideoElement | null): video is HTMLVideoElement {
    return Boolean(video && video.readyState >= 2 && video.videoWidth > 0);
  }

  private drawVideoOrPlaceholder(
    video: HTMLVideoElement | null | undefined,
    fallbackText: string
  ): void {
    if (this.isVideoReady(video)) {
      this.ctx.drawImage(video, 0, 0, this.width, this.height);
    } else {
      this.drawPlaceholder(fallbackText);
    }
  }

  private drawPlaceholder(message: string): void {
    const { ctx, width, height } = this;
    ctx.fillStyle = '#0f131d';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#64748b';
    ctx.font = '600 26px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(message, width / 2, height / 2);
  }

  private drawStartingSoonSlate(): void {
    const { ctx, width, height } = this;
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, '#090b10');
    grad.addColorStop(1, '#13192b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#e2e8f0';
    ctx.font = '700 48px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.brandTitle, width / 2, height / 2 - 20);

    ctx.fillStyle = '#60a5fa';
    ctx.font = '500 22px Inter, system-ui, sans-serif';
    ctx.fillText('Broadcast Starting Soon', width / 2, height / 2 + 34);
  }
}

export class AudioLevelAnalyzer {
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private gainNode: GainNode | null = null;
  private destination: MediaStreamAudioDestinationNode | null = null;
  private dataArray: Uint8Array<ArrayBuffer> | null = null;

  public attachStream(stream: MediaStream): void {
    this.detach();
    if (typeof AudioContext === 'undefined') return;

    this.audioCtx = new AudioContext();
    const source = this.audioCtx.createMediaStreamSource(stream);
    this.gainNode = this.audioCtx.createGain();
    this.analyser = this.audioCtx.createAnalyser();
    this.destination = this.audioCtx.createMediaStreamDestination();
    this.analyser.fftSize = 256;

    source.connect(this.gainNode);
    this.gainNode.connect(this.analyser);
    this.analyser.connect(this.destination);
    this.dataArray = new Uint8Array(this.analyser.frequencyBinCount);
  }

  public setVolume(volume: number): void {
    if (this.gainNode) {
      this.gainNode.gain.value = Math.max(0, Math.min(1, volume));
    }
  }

  public getOutputStream(): MediaStream {
    return this.destination?.stream ?? new MediaStream();
  }

  public getLevel(): number {
    if (!this.analyser || !this.dataArray) return 0;
    this.analyser.getByteFrequencyData(this.dataArray);
    let sum = 0;
    for (let i = 0; i < this.dataArray.length; i++) {
      sum += this.dataArray[i];
    }
    return Math.min(100, Math.round((sum / this.dataArray.length / 255) * 140));
  }

  public detach(): void {
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.analyser = null;
    this.gainNode = null;
    this.destination?.stream.getTracks().forEach((track) => track.stop());
    this.destination = null;
    this.dataArray = null;
  }
}
