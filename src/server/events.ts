import { EventEmitter } from "events";

class PanelEventBus extends EventEmitter {}

export const panelEvents = new PanelEventBus();
panelEvents.setMaxListeners(200);
