/// <reference types="vite/client" />

import type { TodoApi } from "../../shared/todoTypes";
import type { FloatingFocusApi } from "../../shared/floatingFocus";

declare global {
  interface Window {
    todoApi?: TodoApi;
    floatingFocusApi?: FloatingFocusApi;
  }
}
