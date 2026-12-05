import { Qtrn } from '@gg-web-engine/core';
import { WebAudioScene2dComponent } from '../../src/components/web-audio-scene-2d.component';
import { WebAudioScene3dComponent } from '../../src/components/web-audio-scene-3d.component';
import { WebAudioSource3dComponent } from '../../src/components/web-audio-source-3d.component';
import { WebAudioSource2dComponent } from '../../src/components/web-audio-source-2d.component';

/** An `AudioParam` recording how it was written: jumps (`setValueAtTime`) and ramps (`setTargetAtTime`). */
class FakeParam {
  constructor(public value: number) {}
  setValueAtTime = jest.fn();
  setTargetAtTime = jest.fn();
  linearRampToValueAtTime = jest.fn();
  cancelScheduledValues = jest.fn();
}

class FakeNode {
  connect = jest.fn();
  disconnect = jest.fn();
}

class FakeGainNode extends FakeNode {
  public gain = new FakeParam(1);
}

class FakePannerNode extends FakeNode {
  public positionX = new FakeParam(0);
  public positionY = new FakeParam(0);
  public positionZ = new FakeParam(0);
  public orientationX = new FakeParam(1);
  public orientationY = new FakeParam(0);
  public orientationZ = new FakeParam(0);
  public panningModel = 'equalpower';
  public distanceModel = 'inverse';
  public refDistance = 1;
  public maxDistance = 10000;
  public rolloffFactor = 1;
  public coneInnerAngle = 360;
  public coneOuterAngle = 360;
  public coneOuterGain = 0;
}

class FakeStereoPannerNode extends FakeNode {
  public pan = new FakeParam(0);
}

class FakeBufferSource extends FakeNode {
  public buffer: unknown = null;
  public loop = false;
  public loopStart = 0;
  public loopEnd = 0;
  public playbackRate = new FakeParam(1);
  public onended: (() => void) | null = null;
  public offset: number | null = null;
  start = jest.fn((_when: number, offset: number) => {
    this.offset = offset;
  });
  stop = jest.fn();
}

const LISTENER_PARAMS = [
  'positionX',
  'positionY',
  'positionZ',
  'forwardX',
  'forwardY',
  'forwardZ',
  'upX',
  'upY',
  'upZ',
];

class FakeAudioContext {
  public state = 'running';
  public currentTime = 0;
  public sampleRate = 44100;
  public destination = new FakeNode();
  public listener = Object.fromEntries(LISTENER_PARAMS.map(k => [k, new FakeParam(0)]));
  public bufferSources: FakeBufferSource[] = [];
  createGain = jest.fn(() => new FakeGainNode());
  createPanner = jest.fn(() => new FakePannerNode());
  createStereoPanner = jest.fn(() => new FakeStereoPannerNode());
  createBufferSource = jest.fn(() => {
    const node = new FakeBufferSource();
    this.bufferSources.push(node);
    return node;
  });
  createBuffer = jest.fn((channels: number, length: number, sampleRate: number) => ({
    numberOfChannels: channels,
    length,
    sampleRate,
    getChannelData: () => new Float32Array(length),
  }));
  nativeResume = jest.fn(() => {
    this.state = 'running';
    return Promise.resolve();
  });
  nativeSuspend = jest.fn(() => {
    this.state = 'suspended';
    return Promise.resolve();
  });
  resume(): Promise<void> {
    return this.nativeResume();
  }
  suspend(): Promise<void> {
    return this.nativeSuspend();
  }
  close = jest.fn(() => {
    this.state = 'closed';
    return Promise.resolve();
  });
}

type Internals = { bufferSource: FakeBufferSource | null; panner: FakePannerNode };

const clip = { duration: 100 } as unknown as AudioBuffer;
const internals = (x: unknown) => x as Internals;
const bufferOf = (source: unknown) => internals(source).bufferSource;
const fakeContext = (scene: { context: AudioContext }) => scene.context as unknown as FakeAudioContext;
const flushMicrotasks = () => Promise.resolve();

describe('holdUntilUpdate (a world scene before its first tick)', () => {
  let originalAudioContext: unknown;

  beforeEach(() => {
    jest.useFakeTimers();
    originalAudioContext = (global as any).AudioContext;
    (global as any).AudioContext = FakeAudioContext;
  });

  afterEach(() => {
    (global as any).AudioContext = originalAudioContext;
    jest.useRealTimers();
  });

  describe('on a context of its own', () => {
    let scene: WebAudioScene3dComponent;
    let context: FakeAudioContext;

    beforeEach(() => {
      scene = new WebAudioScene3dComponent();
      context = fakeContext(scene);
    });

    afterEach(() => scene.dispose());

    it('keeps autoplay sources silent until the first update, then starts them from the beginning', async () => {
      scene.holdUntilUpdate();
      const source = scene.factory.createSource({ clip, loop: true });
      await flushMicrotasks();
      expect(source.isPlaying).toBe(true);
      expect(bufferOf(source)).toBeNull();
      expect(context.bufferSources).toHaveLength(0);

      context.currentTime = 7; // a long load
      scene.update(16, 16);
      expect(bufferOf(source)).not.toBeNull();
      expect(bufferOf(source)!.offset).toBe(0);
    });

    it('never suspends the context for the hold, so a gesture meanwhile still unlocks it', async () => {
      await scene.init();
      context.state = 'suspended';
      scene.holdUntilUpdate();
      expect(context.nativeSuspend).not.toHaveBeenCalled();
      window.dispatchEvent(new Event('pointerup'));
      expect(context.nativeResume).toHaveBeenCalled();
    });

    it('applies a setPaused(true) made during the hold when it ends', async () => {
      scene.holdUntilUpdate();
      const source = scene.factory.createSource({ clip, loop: true });
      await flushMicrotasks();
      scene.setPaused(true);
      scene.update(16, 16);
      expect(bufferOf(source)).toBeNull();
      scene.setPaused(false);
      expect(bufferOf(source)).not.toBeNull();
    });

    it('plays once the hold ends when the pause was lifted during it', async () => {
      scene.holdUntilUpdate();
      const source = scene.factory.createSource({ clip, loop: true });
      await flushMicrotasks();
      scene.setPaused(true);
      scene.setPaused(false);
      expect(bufferOf(source)).toBeNull();
      scene.update(16, 16);
      expect(bufferOf(source)).not.toBeNull();
    });

    it('keeps a pause from before the hold', () => {
      const source = scene.factory.createSource({ clip, loop: true, autoplay: false });
      source.play();
      scene.setPaused(true);
      expect(context.nativeSuspend).toHaveBeenCalledTimes(1);
      scene.holdUntilUpdate();
      scene.update(16, 16);
      expect(context.state).toBe('suspended');
      expect(context.nativeResume).not.toHaveBeenCalled();
      scene.setPaused(false);
      expect(context.nativeResume).toHaveBeenCalled();
      expect(bufferOf(source)).not.toBeNull();
    });

    it('ends only once: later updates and pauses work as usual', async () => {
      scene.holdUntilUpdate();
      const source = scene.factory.createSource({ clip, loop: true });
      await flushMicrotasks();
      scene.update(16, 16);
      const first = bufferOf(source);
      scene.update(32, 16);
      expect(bufferOf(source)).toBe(first);
      expect(context.bufferSources).toHaveLength(1);
      scene.setPaused(true);
      expect(context.nativeSuspend).toHaveBeenCalledTimes(1);
    });
  });

  it('holds only the world scene on a shared context, not the scene the app keeps for its menus', async () => {
    const menu = new WebAudioScene3dComponent();
    const world = new WebAudioScene3dComponent({ context: menu.context });
    world.holdUntilUpdate();
    const menuSource = menu.factory.createSource({ clip, loop: true, autoplay: false });
    menuSource.play();
    const worldSource = world.factory.createSource({ clip, loop: true });
    await flushMicrotasks();
    expect(bufferOf(menuSource)).not.toBeNull();
    expect(bufferOf(worldSource)).toBeNull();
    world.update(16, 16);
    expect(bufferOf(worldSource)).not.toBeNull();
    world.dispose();
    menu.dispose();
  });

  it('a scene never held plays its sources at once', async () => {
    const scene = new WebAudioScene3dComponent();
    const source = scene.factory.createSource({ clip, loop: true });
    await flushMicrotasks();
    expect(bufferOf(source)).not.toBeNull();
    scene.dispose();
  });

  describe('3D source positions', () => {
    let scene: WebAudioScene3dComponent;

    beforeEach(() => {
      scene = new WebAudioScene3dComponent();
    });

    afterEach(() => scene.dispose());

    const pannerOf = (source: WebAudioSource3dComponent) => internals(source).panner;

    it('jumps every write while held and the first one after the hold, then ramps', async () => {
      scene.holdUntilUpdate();
      const source = scene.factory.createSource({ clip, loop: true }) as WebAudioSource3dComponent;
      await flushMicrotasks();
      const x = pannerOf(source).positionX;
      x.setValueAtTime.mockClear();

      source.position = { x: 10, y: 0, z: 0 };
      source.position = { x: 20, y: 0, z: 0 };
      expect(x.setValueAtTime).toHaveBeenCalledTimes(2);
      expect(x.setTargetAtTime).not.toHaveBeenCalled();

      scene.update(16, 16);
      source.position = { x: 21, y: 0, z: 0 };
      expect(x.setValueAtTime).toHaveBeenLastCalledWith(21, expect.any(Number));
      expect(x.setTargetAtTime).not.toHaveBeenCalled();

      source.position = { x: 22, y: 0, z: 0 };
      expect(x.setTargetAtTime).toHaveBeenCalledWith(22, expect.any(Number), expect.any(Number));
      expect(x.setValueAtTime).toHaveBeenCalledTimes(3);
    });

    it('jumps the first position and orientation of a new source in a running world, then ramps', async () => {
      const source = scene.factory.createSource({ clip, loop: true }) as WebAudioSource3dComponent;
      await flushMicrotasks(); // playing, at the origin
      const panner = pannerOf(source);
      panner.positionX.setValueAtTime.mockClear();
      panner.orientationX.setValueAtTime.mockClear();

      source.position = { x: 50, y: 0, z: 0 };
      source.rotation = Qtrn.fromEuler({ x: 0, y: 0, z: Math.PI / 2 });
      expect(panner.positionX.setValueAtTime).toHaveBeenCalledWith(50, expect.any(Number));
      expect(panner.positionX.setTargetAtTime).not.toHaveBeenCalled();
      expect(panner.orientationX.setValueAtTime).toHaveBeenCalledTimes(1);
      expect(panner.orientationX.setTargetAtTime).not.toHaveBeenCalled();

      source.position = { x: 51, y: 0, z: 0 };
      source.rotation = Qtrn.O;
      expect(panner.positionX.setTargetAtTime).toHaveBeenCalledWith(51, expect.any(Number), expect.any(Number));
      expect(panner.orientationX.setTargetAtTime).toHaveBeenCalledTimes(1);
    });

    it('a position set before play() is where it starts; later moves ramp', async () => {
      const source = scene.factory.createSource({ clip, loop: true, autoplay: false }) as WebAudioSource3dComponent;
      source.position = { x: 5, y: 0, z: 0 };
      source.play();
      const x = pannerOf(source).positionX;
      expect(x.setValueAtTime).toHaveBeenLastCalledWith(5, expect.any(Number));
      source.position = { x: 6, y: 0, z: 0 };
      expect(x.setTargetAtTime).toHaveBeenCalledWith(6, expect.any(Number), expect.any(Number));
    });
  });

  describe('2D source pan and distance gain', () => {
    it('jumps on the first update after the hold, then ramps', async () => {
      const scene = new WebAudioScene2dComponent();
      scene.setActiveListener({ position: { x: 0, y: 0 }, rotation: 0 } as any);
      scene.holdUntilUpdate();
      const source = scene.factory.createSource({ clip, loop: true }) as WebAudioSource2dComponent;
      scene.registerSource(source);
      await flushMicrotasks();
      const { panner, distanceGain } = source as unknown as {
        panner: FakeStereoPannerNode;
        distanceGain: FakeGainNode;
      };
      source.position = { x: 500, y: 0 };
      panner.pan.setValueAtTime.mockClear();
      distanceGain.gain.setValueAtTime.mockClear();

      scene.update(16, 16);
      expect(bufferOf(source)).not.toBeNull();
      expect(panner.pan.setValueAtTime).toHaveBeenCalledWith(1, expect.any(Number));
      expect(distanceGain.gain.setValueAtTime).toHaveBeenCalledTimes(1);
      expect(panner.pan.setTargetAtTime).not.toHaveBeenCalled();

      scene.update(32, 16);
      expect(panner.pan.setTargetAtTime).toHaveBeenCalledTimes(1);
      expect(distanceGain.gain.setTargetAtTime).toHaveBeenCalledTimes(1);
      scene.dispose();
    });

    const nodesOf = (source: WebAudioSource2dComponent) =>
      source as unknown as { panner: FakeStereoPannerNode; distanceGain: FakeGainNode };

    it('jumps into place when it is first positioned after play() started it at the origin, then ramps', async () => {
      const scene = new WebAudioScene2dComponent();
      scene.setActiveListener({ position: { x: 0, y: 0 }, rotation: 0 } as any);
      scene.update(16, 16); // a running world, never held
      const source = scene.factory.createSource({ clip, loop: true }) as WebAudioSource2dComponent;
      scene.registerSource(source);
      await flushMicrotasks(); // autoplay: playing, pan and gain as heard from the origin
      const { panner, distanceGain } = nodesOf(source);
      panner.pan.setValueAtTime.mockClear();
      distanceGain.gain.setValueAtTime.mockClear();

      source.position = { x: 500, y: 0 }; // its owner places it on its next tick
      scene.update(32, 16);
      expect(panner.pan.setValueAtTime).toHaveBeenCalledWith(1, expect.any(Number));
      expect(distanceGain.gain.setValueAtTime).toHaveBeenCalledTimes(1);
      expect(panner.pan.setTargetAtTime).not.toHaveBeenCalled();
      expect(distanceGain.gain.setTargetAtTime).not.toHaveBeenCalled();

      source.position = { x: 0.5, y: 0 };
      scene.update(48, 16);
      expect(panner.pan.setTargetAtTime).toHaveBeenCalledWith(0.5, expect.any(Number), expect.any(Number));
      expect(distanceGain.gain.setTargetAtTime).toHaveBeenCalledTimes(1);
      expect(panner.pan.setValueAtTime).toHaveBeenCalledTimes(1);
      scene.dispose();
    });

    it('ramps a source that is never positioned (it stays at the origin) as the listener moves', async () => {
      const scene = new WebAudioScene2dComponent();
      const listener = { position: { x: 0, y: 0 }, rotation: 0 };
      scene.setActiveListener(listener as any);
      const source = scene.factory.createSource({ clip, loop: true }) as WebAudioSource2dComponent;
      scene.registerSource(source);
      await flushMicrotasks();
      const { panner } = nodesOf(source);
      scene.update(16, 16);
      panner.pan.setValueAtTime.mockClear();

      listener.position = { x: 0.25, y: 0 };
      scene.update(32, 16);
      listener.position = { x: 0.5, y: 0 };
      scene.update(48, 16);
      expect(panner.pan.setValueAtTime).not.toHaveBeenCalled();
      expect(panner.pan.setTargetAtTime).toHaveBeenLastCalledWith(-0.5, expect.any(Number), expect.any(Number));
      scene.dispose();
    });
  });

  describe('a context that is not running (held back by the browser until a gesture)', () => {
    it('jumps every 3D position and orientation write, and the first one once it runs, then ramps', async () => {
      const scene = new WebAudioScene3dComponent();
      const context = fakeContext(scene);
      context.state = 'suspended';
      const source = scene.factory.createSource({ clip, loop: true }) as WebAudioSource3dComponent;
      await flushMicrotasks();
      const panner = internals(source).panner;
      panner.positionX.setValueAtTime.mockClear();
      panner.orientationX.setValueAtTime.mockClear();

      // the world runs on behind a "tap to start" screen
      source.position = { x: 10, y: 0, z: 0 };
      source.position = { x: 20, y: 0, z: 0 };
      source.rotation = Qtrn.fromEuler({ x: 0, y: 0, z: Math.PI / 2 });
      source.rotation = Qtrn.O;
      expect(panner.positionX.setValueAtTime).toHaveBeenCalledTimes(2);
      expect(panner.positionX.setValueAtTime).toHaveBeenLastCalledWith(20, expect.any(Number));
      expect(panner.positionX.setTargetAtTime).not.toHaveBeenCalled();
      expect(panner.orientationX.setValueAtTime).toHaveBeenCalledTimes(2);
      expect(panner.orientationX.setTargetAtTime).not.toHaveBeenCalled();

      context.state = 'running';
      source.position = { x: 21, y: 0, z: 0 };
      expect(panner.positionX.setValueAtTime).toHaveBeenLastCalledWith(21, expect.any(Number));
      expect(panner.positionX.setTargetAtTime).not.toHaveBeenCalled();
      source.position = { x: 22, y: 0, z: 0 };
      expect(panner.positionX.setTargetAtTime).toHaveBeenCalledWith(22, expect.any(Number), expect.any(Number));
      expect(panner.positionX.setValueAtTime).toHaveBeenCalledTimes(3);
      scene.dispose();
    });

    it("jumps WebKit's 'interrupted' state the same way", async () => {
      const scene = new WebAudioScene3dComponent();
      const source = scene.factory.createSource({ clip, loop: true }) as WebAudioSource3dComponent;
      await flushMicrotasks();
      const x = internals(source).panner.positionX;
      source.position = { x: 1, y: 0, z: 0 };
      source.position = { x: 2, y: 0, z: 0 };
      expect(x.setTargetAtTime).toHaveBeenCalledTimes(1);

      fakeContext(scene).state = 'interrupted'; // a phone call
      x.setValueAtTime.mockClear();
      source.position = { x: 3, y: 0, z: 0 };
      expect(x.setValueAtTime).toHaveBeenCalledWith(3, expect.any(Number));
      expect(x.setTargetAtTime).toHaveBeenCalledTimes(1);
      scene.dispose();
    });

    it('jumps 2D pan and distance gain on every update, and on the first one once it runs, then ramps', async () => {
      const scene = new WebAudioScene2dComponent();
      const context = fakeContext(scene);
      context.state = 'suspended';
      scene.setActiveListener({ position: { x: 0, y: 0 }, rotation: 0 } as any);
      const source = scene.factory.createSource({ clip, loop: true }) as WebAudioSource2dComponent;
      scene.registerSource(source);
      source.position = { x: 0.25, y: 0 };
      await flushMicrotasks();
      const { panner } = source as unknown as { panner: FakeStereoPannerNode };
      panner.pan.setValueAtTime.mockClear();

      scene.update(16, 16);
      source.position = { x: 0.5, y: 0 };
      scene.update(32, 16);
      expect(panner.pan.setValueAtTime).toHaveBeenCalledTimes(2);
      expect(panner.pan.setTargetAtTime).not.toHaveBeenCalled();

      context.state = 'running';
      source.position = { x: 0.75, y: 0 };
      scene.update(48, 16);
      expect(panner.pan.setValueAtTime).toHaveBeenLastCalledWith(0.75, expect.any(Number));
      expect(panner.pan.setTargetAtTime).not.toHaveBeenCalled();
      source.position = { x: 1, y: 0 };
      scene.update(64, 16);
      expect(panner.pan.setTargetAtTime).toHaveBeenCalledWith(1, expect.any(Number), expect.any(Number));
      scene.dispose();
    });
  });
});
