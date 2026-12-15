/*
  This program and the accompanying materials are
  made available under the terms of the Eclipse Public License v2.0 which accompanies
  this distribution, and is available at https://www.eclipse.org/legal/epl-v20.html
  
  SPDX-License-Identifier: EPL-2.0
  
  Copyright Contributors to the Zowe Project.
*/
import { Injectable, Inject, Component, Optional, OnInit, Injector } from '@angular/core';
import {
  Angular2InjectionTokens, Angular2PluginWindowActions, Angular2PluginWindowEvents,
  Angular2PluginSessionEvents, Angular2PluginViewportEvents, Angular2PluginThemeEvents
} from '../../../../pluginlib/inject-resources';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { BaseLogger } from '../../../../app/shared/logger'
import { IFRAME_NAME_PREFIX, INNER_IFRAME_NAME } from 'app/shared/named-elements';
import { IFramePluginFactory } from './iframe-plugin-factory';

/**
 * The calls an iframe may make into the desktop. These mirror what bootstrap/web/iframe-adapter.js
 * exposes, plus registerAdapterInstance and resolveCloseHandler which the adapter sends internally.
 * Anything else, such as ZoweZLUX.pluginManager.includeScript or a path through constructor/__proto__,
 * would let iframe content run arbitrary desktop functions, so it is rejected before any property
 * lookup happens.
 */
const IFRAME_CALLABLE_FUNCTIONS: ReadonlySet<string> = new Set([
  'registerAdapterInstance',
  'resolveCloseHandler',
  'ZoweZLUX.pluginManager.getPlugin',
  'ZoweZLUX.pluginManager.loadPlugins',
  'ZoweZLUX.uriBroker.desktopRootUri',
  'ZoweZLUX.uriBroker.datasetMetadataHlqUri',
  'ZoweZLUX.uriBroker.datasetMetadataUri',
  'ZoweZLUX.uriBroker.datasetCopyUri',
  'ZoweZLUX.uriBroker.datasetContentsUri',
  'ZoweZLUX.uriBroker.VSAMdatasetContentsUri',
  'ZoweZLUX.uriBroker.unixFileUri',
  'ZoweZLUX.uriBroker.omvsSegmentUri',
  'ZoweZLUX.uriBroker.rasUri',
  'ZoweZLUX.uriBroker.serverRootUri',
  'ZoweZLUX.uriBroker.pluginResourceUri',
  'ZoweZLUX.uriBroker.pluginListUri',
  'ZoweZLUX.uriBroker.pluginConfigForScopeUri',
  'ZoweZLUX.uriBroker.pluginConfigUri',
  'ZoweZLUX.uriBroker.pluginWSUri',
  'ZoweZLUX.uriBroker.pluginRESTUri',
  'ZoweZLUX.dispatcher.getAbstractActionById',
  'ZoweZLUX.dispatcher.getAbstractActions',
  'ZoweZLUX.dispatcher.makeAction',
  'ZoweZLUX.dispatcher.makeActionFromObject',
  'ZoweZLUX.dispatcher.invokeAction',
  'ZoweZLUX.dispatcher.registerAction',
  'ZoweZLUX.dispatcher.registerAbstractAction',
  'ZoweZLUX.notificationManager.notify',
  'ZoweZLUX.notificationManager.serverNotify',
  'ZoweZLUX.notificationManager.dismissNotification',
  'ZoweZLUX.notificationManager.removeAll',
  'ZoweZLUX.notificationManager.getCount',
  'ZoweZLUX.notificationManager.addMessageHandler',
  'ZoweZLUX.notificationManager.removeMessageHandler',
  'ZoweZLUX.notificationManager.createNotification',
  'ZoweZLUX.globalization.getLanguage',
  'ZoweZLUX.globalization.getLocale',
  'ZoweZLUX.globalization.setLanguage',
  'ZoweZLUX.globalization.setLocale',
  'windowActions.close',
  'windowActions.minimize',
  'windowActions.maximize',
  'windowActions.restore',
  'windowActions.setTitle',
  'windowActions.setPosition',
  'windowActions.spawnContextMenu',
  'viewportEvents.registerCloseHandler',
  'viewportEvents.spawnContextMenu'
]);

@Component({
  selector: 'rs-com-mvd-iframe-component',
  templateUrl: './iframe-plugin.component.html',
  styleUrls: ['./iframe-plugin.component.css']
})

@Injectable()
export class IFramePluginComponent implements OnInit {
  private readonly logger: ZLUX.ComponentLogger = BaseLogger;
  startingPage: SafeResourceUrl;
  iframeId: string;
  instanceId: number = -1;
  frameSource: any;
  frameOrigin: string = '';
  responses: any = {};
  DEFAULT_CLOSE_TIMEOUT: number = 5000;
  dragOn = false;
  mouseDown = false;
  iFrameElement: HTMLElement;

  constructor(
    @Optional() @Inject(Angular2InjectionTokens.WINDOW_ACTIONS) private windowActions: Angular2PluginWindowActions,
    @Optional() @Inject(Angular2InjectionTokens.WINDOW_EVENTS) private windowEvents: Angular2PluginWindowEvents,
    @Inject(Angular2InjectionTokens.VIEWPORT_EVENTS) private viewportEvents: Angular2PluginViewportEvents,
    @Inject(Angular2InjectionTokens.PLUGIN_DEFINITION) private pluginDefintion: ZLUX.ContainerPluginDefinition,
    @Inject(Angular2InjectionTokens.LAUNCH_METADATA) private launchMetadata: any,
    @Inject(Angular2InjectionTokens.SESSION_EVENTS) private sessionEvents: Angular2PluginSessionEvents,
    @Optional() @Inject(Angular2InjectionTokens.THEME_EVENTS) private themeEvents: Angular2PluginThemeEvents,
    private injector: Injector,
    private sanitizer: DomSanitizer,
    private iFramePluginFactory: IFramePluginFactory
  ) {
    addEventListener("message", this.postMessageListener.bind(this));
    //The following references are to suppress typescript warnings
    // this.iFrameMouseOver;
    this.registerWindowEvents();

    const pluginDefinition = this.iFramePluginFactory.pluginDefinition;
    const instanceId = this.iFramePluginFactory.instanceId;
    const basePlugin = pluginDefinition.getBasePlugin();
    const startingPageUri = this.getStartingPageUri(basePlugin);
    this.logger.debug('ZWED5308I', startingPageUri); //this.logger.debug('iframe startingPageUri', startingPageUri);
    const safeStartingPageUri: SafeResourceUrl = this.sanitizer.bypassSecurityTrustResourceUrl(startingPageUri);
    this.logger.info(`ZWED5053I`, startingPageUri); //this.logger.info(`Loading iframe, URI=${startingPageUri}`);
    const theIframeId = IFRAME_NAME_PREFIX + (instanceId); //Syncs the IFrame ID with its instance ID counterpart

    this.startingPage = safeStartingPageUri;
    this.iframeId = theIframeId;
  }

  ngOnInit(): void {
  }

  private getStartingPageUri(basePlugin: ZLUX.Plugin): string {
    let startingPage;
    let startingPageUri;

    //remote iframe with destination property
    if (basePlugin.getWebContent().destination > '') {
      startingPageUri = ZoweZLUX.uriBroker.pluginIframeUri(basePlugin, '');
    }
    //iframe with startingPage property
    else {
      startingPage = basePlugin.getWebContent().startingPage || 'index.html';
      if (startingPage.startsWith('http://') || startingPage.startsWith('https://')) {
        startingPageUri = startingPage;
      } else {
        startingPageUri = ZoweZLUX.uriBroker.pluginResourceUri(basePlugin, startingPage);
      }
    }

    this.logger.debug('ZWED5307I', startingPage); //this.logger.debug('iframe startingPage', startingPage);
    return startingPageUri;
  }

  private postWindowEvent(originCall: string) {
    this.frameSource.postMessage({
      key: -1,
      originCall: originCall,
      instanceId: this.instanceId
    }, this.frameOrigin)
  }

  /**
   * The window the adapter runs in, which is the same window the application manager delivers
   * dispatchData to: the inner iframe named INNER_IFRAME_NAME when this iframe is a remote-app
   * wrapper served from the desktop origin, otherwise this component's own iframe. Exactly that
   * window is accepted; any other frame the plugin page embeds (previewed documents, third-party
   * content) is not. A Window reference (message.source) cannot be spoofed by a third party.
   */
  private getAdapterFrame(): HTMLIFrameElement | null {
    const iframe = document.getElementById(this.iframeId) as HTMLIFrameElement | null;
    if (!iframe || !iframe.contentWindow) {
      return null;
    }
    try {
      const innerIframe = iframe.contentWindow.document.getElementById(INNER_IFRAME_NAME);
      // The element belongs to the wrapper's realm, so instanceof HTMLIFrameElement would be false.
      if (innerIframe && innerIframe.tagName === 'IFRAME') {
        return innerIframe as HTMLIFrameElement;
      }
    } catch (e) {
      // The plugin page has another origin than the desktop, so it is not a wrapper.
    }
    return iframe;
  }

  /**
   * The origin the adapter frame was pointed at. A WindowProxy stays the same object when its frame
   * navigates, so the window check alone would still accept the frame after it moved to another
   * origin; the sender's origin must also match.
   */
  private getExpectedOrigin(frame: HTMLIFrameElement): string | null {
    try {
      const origin = new URL(frame.src, frame.ownerDocument.baseURI).origin;
      return origin === 'null' ? null : origin;
    } catch (e) {
      return null;
    }
  }

  private isMessageFromAdapterFrame(message: any): boolean {
    if (!message.source) {
      return false;
    }
    if (this.frameSource) {
      return message.source === this.frameSource && message.origin === this.frameOrigin;
    }
    const frame = this.getAdapterFrame();
    if (!frame || message.source !== frame.contentWindow) {
      return false;
    }
    return message.origin === this.getExpectedOrigin(frame);
  }

  private registerWindowEvents() {
    window.addEventListener("blur", (event) => { //Checks if focus is lost from the desktop
      if (this.iFrameElement != null && document.activeElement?.className == "mvd-iframe") //Checks if an IFrame caused it
      {
        const windowManager: MVDWindowManagement.WindowManagerServiceInterface = this.injector.get(MVDWindowManagement.Tokens.WindowManagerToken);
        let stringId = this.iFrameElement.id.replace(/[^0-9\.]+/g, ""); //Extracts the instance ID from the IFrame ID
        windowManager.requestWindowFocus(parseInt(stringId, 10));
      }
    }, false);

    window.addEventListener("mouseover", (event) => {
      window.focus(); //Without giving focus back to the desktop, there is no easy way to tell for clicks between IFrame to IFrame
    }, false);


    window.addEventListener("mousedown", (event) => {
      this.mouseDown = true;
      setTimeout(() => {
        if (this.mouseDown == true) {
          this.dragOn = true;
          if (this.iFrameElement != null) {
            this.iFrameElement.style.pointerEvents = "none";
          }
        } else {
          this.dragOn = false;
        }
      }, 100)
    }, false);

    window.addEventListener("mouseup", (event) => {
      this.mouseDown = false;
      this.dragOn = false;
      if (this.iFrameElement != null) {
        this.iFrameElement.style.pointerEvents = "auto";
      }
    }, false);
  }

  private postMessageListener(message: any): void {
    if (!message.data.request || !message.data.request.function || message.data.key === undefined
      || message.data.request.instanceId === undefined) {
      return;
    }
    if (!this.isMessageFromAdapterFrame(message)) {
      this.logger.warn("ZWED5324W", this.iframeId, message.origin); //this.logger.warn(`Rejected postMessage for iframe ${this.iframeId} not originating from its own contentWindow, origin=${message.origin}`);
      return;
    }
    let data: any = message.data;
    let key: number = message.data.key;
    let fnString: string = data.request.function;
    let split: Array<string> = fnString.split('.');
    if (split[0] === 'registerAdapterInstance' && this.instanceId == -1) {
      // Only the adapter for the instance this component was created for may register, and only once.
      if (data.request.instanceId !== this.iFramePluginFactory.instanceId) {
        this.logger.warn("ZWED5324W", this.iframeId, message.origin);
        return;
      }
      this.instanceId = data.request.instanceId;
      this.frameSource = message.source;
      this.frameOrigin = message.origin;
      try {
        this.frameSource.postMessage({
          key: -1,
          constructorData: {
            pluginDef: JSON.parse(JSON.stringify(this.pluginDefintion)),
            launchMetadata: this.launchMetadata
          },
          instanceId: this.instanceId
        }, this.frameOrigin)
      } catch (e) {
        this.frameSource.postMessage({
          key: -1,
          constructorData: {
            pluginDef: {},
            launchMetadata: this.launchMetadata
          },
          instanceId: this.instanceId,
          error: 'Unable to parse plugin definition'
        }, this.frameOrigin);
        this.logger.warn("ZWED5172W", e); //this.logger.warn('Unable to parse plugin definition.  Error: ', e);
      }
      this.windowEvents.minimized.subscribe(() => {
        this.postWindowEvent('windowEvents.minimized');
      });
      this.windowEvents.maximized.subscribe(() => {
        this.postWindowEvent('windowEvents.maximized');
      });
      this.windowEvents.restored.subscribe(() => {
        this.postWindowEvent('windowEvents.restored');
      });
      this.windowEvents.moved.subscribe(() => {
        this.postWindowEvent('windowEvents.moved');
      });
      this.windowEvents.resized.subscribe(() => {
        this.postWindowEvent('windowEvents.resized');
      });
      this.windowEvents.titleChanged.subscribe(() => {
        this.postWindowEvent('windowEvents.titleChanged');
      });
      this.sessionEvents.login.subscribe(() => {
        this.postWindowEvent('sessionEvents.login')
      });
      this.sessionEvents.sessionExpire.subscribe(() => {
        this.postWindowEvent('sessionEvents.sessionExpire')
      });
      this.themeEvents.colorChanged.subscribe(() => {
        this.postWindowEvent('themeEvents.colorChanged')
      });
      this.themeEvents.sizeChanged.subscribe(() => {
        this.postWindowEvent('themeEvents.sizeChanged')
      });
      this.themeEvents.wallpaperChanged.subscribe(() => {
        this.postWindowEvent('themeEvents.wallpaperChanged')
      });
      this.sessionEvents.autosaveEmitter.subscribe(() => {
        this.postWindowEvent('sessionEvents.saveData')
      });
      return;
    }
    if (data.request.instanceId === this.instanceId && message.source === this.frameSource
      && message.origin === this.frameOrigin) {
      this.resolvePromisesRecursively(this.translateFunction(message)).then(res => {
        message.source.postMessage({
          key: key,
          value: res,
          originCall: data.request.function,
          instanceId: data.request.instanceId
        }, this.frameOrigin);
      });
    }
    return;
  }

  private resolvePromisesRecursively(p: any) {
    if (p instanceof Promise) {
      return p.then(res => {
        this.resolvePromisesRecursively(res);
      })
    } else {
      return Promise.resolve(p);
    }
  }

  private getAttrib(object: object, path: string) {
    if (object === undefined || path === undefined ||
      typeof path !== 'string' || typeof object !== 'object') return undefined;
    let objCopy: object = Object.assign({}, object);
    try {
      let props = (path || '').split('.');
      for (let i = 0; i < props.length; i++) {
        objCopy = (objCopy as any)[props[i]];
      }
    } catch (e) {
      return undefined;
    }
    return (objCopy === undefined) ? undefined : objCopy;
  }

  private addActionsToContextMenu(key: number, source: any, origin: string, itemsArray: Array<any>, type: string) {
    try {
      let copy = JSON.parse(JSON.stringify(itemsArray));
      for (let i = 0; i < copy.length; i++) {
        copy[i].action = () => {
          source.postMessage({
            key: key,
            originCall: type + '.spawnContextMenu',
            instanceId: this.instanceId,
            contextMenuItemIndex: i
          }, origin)
        }
      }
      return copy;
    } catch (e) {
      this.logger.warn('ZWED5151E', e); //this.logger.warn('Unable to parse context menu items.  Error: ', e);
      return undefined;
    }
  }

  private windowActionsHandler(fnSplit: Array<string>, args: Array<any>, message: any) {
    let fn: Function;
    let fnRet: any;
    let fnString: string = message.data.request.function;
    fn = (this.getAttrib(Object.assign({}, this.windowActions), fnSplit.join('.')) as Function);
    if (typeof fn === 'function') {
      fn = fn.bind(this.windowActions);
      if (args.length === 0) {
        fnRet = fn();
      } else {
        if (fnString == 'windowActions.spawnContextMenu' && Array.isArray(args[2])) {
          args[2] = this.addActionsToContextMenu(message.data.key, message.source, message.origin, args[2], 'windowActions')
        }
        fnRet = fn(...args);
      }
      return fnRet;
    } else {
      return undefined;
    }
  }

  private viewportEventsHandler(fnSplit: Array<string>, args: Array<any>, message: any) {
    let fn: Function;
    let fnString: string = message.data.request.function;
    fn = (this.getAttrib(Object.assign({}, this.viewportEvents), fnSplit.join('.')) as Function);
    if (typeof fn === 'function') {
      fn = fn.bind(this.viewportEvents);
      if (fnString === 'viewportEvents.registerCloseHandler' && args.length === 1) {
        let that = this;
        args[0] = function (): Promise<void> {
          return new Promise(function (resolve: any, reject: any) {
            that.responses[message.data.key] = {
              resolve: function () {
                resolve();
              }
            }
            message.source.postMessage({
              key: message.data.key,
              originCall: 'viewportEvents.callCloseHandler',
              instanceId: that.instanceId
            }, message.origin)
            setTimeout(() => {
              resolve();
            }, that.DEFAULT_CLOSE_TIMEOUT)
          }.bind(this))
        }
        return fn(...args);
      } else if (fnString == 'viewportEvents.spawnContextMenu' && Array.isArray(args[2])) {
        args[2] = this.addActionsToContextMenu(message.data.key, message.source, message.origin, args[2], 'viewportEvents');
        return fn(...args);
      }
      return undefined;
    }
    return undefined;
  }

  private zoweZLUXHandler(split: Array<string>, args: Array<any>, message: any) {
    let fn: Function;
    let fnRet: any;
    let fnString: string = message.data.request.function;
    let instanceId: number = message.data.request.instanceId;
    // TODO: This looks like Iframe handler workaround code. Is this still relevant?
    let fakeHMA = function (this: any, key: any, notification: any) {
      try {
        message.source.postMessage({
          key: key,
          originCall: 'handleMessageAdded',
          notification: notification,
          instanceId: instanceId
        }, message.origin)
      } catch (e) { /* TODO: Every once in a while, message.source won't exist after app2app.
        This could be a timing issue with the echoes or at least, doesn't seem to affect app2app. */
        this.logger.warn("ZWED5199W", 'handleMessageAdded'); //this.logger.warn("Attempted to postMessage for type %s without source", e);
      }
    }
    let fakeHMR = function (this: any, key: any, notificationId: any) {
      try {
        message.source.postMessage({
          key: key,
          originCall: 'handleMessageRemoved',
          notificationId: notificationId,
          instanceId: instanceId
        }, message.origin)
      } catch (e) { /* TODO: Every once in a while, message.source won't exist after app2app.
        This could be a timing issue with the echoes or at least, doesn't seem to affect app2app. */
        this.logger.warn("ZWED5199W", 'handleMessageRemoved'); //this.logger.warn("Attempted to postMessage for type %s without source", e);
      }
    }
    fn = (this.getAttrib(Object.assign({}, ZoweZLUX), split.join('.')) as Function);
    if (typeof fn === 'function') {
      fn = fn.bind((ZoweZLUX as any)[split[0]]);
      if (args.length === 0) {
        fnRet = fn();
      } else {
        if (fnString === 'ZoweZLUX.notificationManager.addMessageHandler') {
          args[0] = {
            handleMessageAdded(notification: any) {
              fakeHMA(message.data.key, notification);
            },
            handleMessageRemoved(id: any) {
              fakeHMR(message.data.key, id);
            }
          }
        }
        fnRet = fn(...args);
      }
      return fnRet;
    } else {
      return undefined;
    }
  }

  private translateFunction(message: any) {
    let args = message.data.request.args || [];
    let fnString: string = message.data.request.function;
    if (!IFRAME_CALLABLE_FUNCTIONS.has(fnString)) {
      this.logger.warn("ZWED5327W", this.iframeId, fnString); //this.logger.warn(`Rejected call from iframe ${this.iframeId} to function not available to iframes, function=${fnString}`);
      return undefined;
    }
    let split: Array<string> = fnString.split('.');
    if (split.length > 0) {
      switch (split[0]) {
        case 'ZoweZLUX':
          split.shift();
          return this.zoweZLUXHandler(split, args, message);
        case 'windowActions':
          split.shift();
          return this.windowActionsHandler(split, args, message);
        case 'viewportEvents':
          split.shift();
          return this.viewportEventsHandler(split, args, message);
        case 'resolveCloseHandler':
          if (this.responses[args[0]]) {
            this.responses[args[0]].resolve();
          }
          return undefined;
        default:
          return undefined;
      }
    }
  }

  iFrameMouseOver(event: any) {
    this.iFrameElement = event.target;
    if (this.dragOn) {
      event.target.style.pointerEvents = "none";
    }
    else {
      event.target.style.pointerEvents = "auto";
    }
  }
}
