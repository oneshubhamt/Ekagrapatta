/* =========================================================================
 * BROWSER PLATFORM AUGMENTATIONS (COLLISION-FREE WITH TS 7.1 lib.dom.d.ts)
 * =========================================================================
 * Note: Standard APIs already present in lib.dom.d.ts (document.startViewTransition,
 * navigator.locks, navigator.wakeLock, requestIdleCallback) are intentionally NOT
 * redeclared here to prevent TS2717 duplicate-identifier collisions.
 */

/** Apple WebKit extends AudioContextState with 'interrupted' on lock/sleep/phone calls. */
export type AudioContextStateWithInterrupted = AudioContextState | 'interrupted';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: readonly string[];
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

export interface EpLaunchParams {
  readonly targetURL?: string | null;
}

export interface EpLaunchQueue {
  setConsumer(consumer: (launchParams: EpLaunchParams) => void): void;
}

export interface EpTrustedScriptURL {
  toString(): string;
}

export interface EpTrustedTypePolicyOptions {
  createScriptURL?: (input: string) => string;
}

export interface EpTrustedTypePolicy {
  readonly name: string;
  createScriptURL(input: string): EpTrustedScriptURL;
}

export interface EpTrustedTypePolicyFactory {
  createPolicy(name: string, rules: EpTrustedTypePolicyOptions): EpTrustedTypePolicy;
}

export interface EpServiceWorkerContainer extends ServiceWorkerContainer {
  register(
    scriptURL: string | URL | EpTrustedScriptURL,
    options?: RegistrationOptions
  ): Promise<ServiceWorkerRegistration>;
}

export interface EpNavigationHistoryEntry {
  readonly index: number;
  readonly key: string;
  readonly id: string;
  readonly url: string | null;
  getState(): unknown;
}

export interface EpNavigationResult {
  readonly committed?: Promise<EpNavigationHistoryEntry>;
  readonly finished?: Promise<EpNavigationHistoryEntry>;
}

export interface EpNavigateEvent extends Event {
  readonly canIntercept: boolean;
  readonly hashChange: boolean;
  readonly downloadRequest: string | null;
  readonly formData: FormData | null;
  readonly hasUAVisualTransition?: boolean;
  readonly info?: unknown;
  readonly navigationType: 'push' | 'replace' | 'reload' | 'traverse';
  readonly destination: {
    readonly url: string;
    readonly index: number;
    getState(): unknown;
  };
  intercept(options?: {
    focusReset?: 'after-transition' | 'manual';
    scroll?: 'after-transition' | 'manual';
    handler?: () => void | Promise<void>;
  }): void;
}

export interface EpNavigation extends EventTarget {
  readonly currentEntry: EpNavigationHistoryEntry | null;
  entries(): EpNavigationHistoryEntry[];
  navigate(
    url: string,
    options?: { state?: unknown; history?: 'auto' | 'push' | 'replace'; info?: unknown }
  ): EpNavigationResult;
  back(options?: { info?: unknown }): EpNavigationResult;
  updateCurrentEntry(options: { state: unknown }): void;
  addEventListener(type: 'navigate', listener: (ev: EpNavigateEvent) => void, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void;
  removeEventListener(type: 'navigate', listener: (ev: EpNavigateEvent) => void, options?: boolean | EventListenerOptions): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void;
}

/** Narrow window view exposing optional browser/WebKit/PWA APIs without clashing with lib.dom.d.ts. */
export type PlatformWindow = Window & {
  readonly webkitAudioContext?: typeof AudioContext;
  readonly launchQueue?: EpLaunchQueue;
  readonly trustedTypes?: EpTrustedTypePolicyFactory;
  readonly navigation?: EpNavigation;
};

declare global {
  interface WindowEventMap {
    beforeinstallprompt: BeforeInstallPromptEvent;
    appinstalled: Event;
  }

  interface DocumentEventMap {
    /** W3C Page Lifecycle API 'resume' event fired when a frozen tab/PWA wakes. */
    resume: Event;
  }
}
