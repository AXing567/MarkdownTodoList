/// <reference types="vite/client" />

import type { TodoApi } from "../../shared/todoTypes";
import type { FloatingFocusApi } from "../../shared/floatingFocus";
import type { CodexRunnerApi } from "../../shared/codexRunner";
import type { CodexPluginBridgeApi } from "../../shared/codexPluginBridge";

declare global {
  interface Window {
    todoApi?: TodoApi;
    floatingFocusApi?: FloatingFocusApi;
    codexRunnerApi?: CodexRunnerApi;
    codexPluginBridgeApi?: CodexPluginBridgeApi;
  }
}
