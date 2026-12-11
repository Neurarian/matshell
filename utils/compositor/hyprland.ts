import { Gdk } from "ags/gtk4";
import app from "ags/gtk4/app";
import GObject, { register } from "ags/gobject";
import { createBinding, createConnection, Accessor } from "ags";
import { CompositorAdapter, Monitor, Workspace, Client } from "./types";

// Lazy import
// Type as any since we cant import Hyprland.Hyprland directly
let Hyprland: any = null;
function getHyprland() {
  if (Hyprland !== null) return Hyprland;

  try {
    Hyprland = (globalThis as any).imports.gi.AstalHyprland;
    return Hyprland;
  } catch (error) {
    throw new Error("AstalHyprland library not installed");
  }
}

// Map AstalHyprland objects to compositor-agnostic types
function toMonitor(m: any, focused: boolean): Monitor {
  return {
    name: m.get_name(),
    width: m.get_width(),
    height: m.get_height(),
    x: m.get_x(),
    y: m.get_y(),
    focused,
    scale: m.get_scale(),
  };
}

function toWorkspace(ws: any, focused: boolean): Workspace {
  return {
    id: ws.get_id(),
    name: ws.get_name(),
    focused,
    occupied: ws.get_clients().length > 0,
    monitor: ws.get_monitor()?.get_name() || "",
  };
}

function toClient(c: any, focused: boolean): Client {
  return {
    address: c.get_address(),
    title: c.get_title(),
    class: c.get_class(),
    workspace: c.get_workspace()?.get_id() || 0,
    monitor: c.get_monitor()?.get_name() || "",
    floating: c.get_floating(),
    fullscreen: c.get_fullscreen() !== 0,
    focused,
  };
}

// Create a unified reactive interface of compositor data to use in components
@register({ GTypeName: "HyprlandAdapter" })
export class HyprlandAdapter
  extends GObject.Object
  implements CompositorAdapter
{
  readonly name = "hyprland";
  // Type as any since we cant import Hyprland.Hyprland directly
  readonly hyprland: any;

  readonly focusedMonitor: Accessor<Monitor | null>;
  readonly monitors: Accessor<Monitor[]>;
  readonly focusedWorkspace: Accessor<Workspace | null>;
  readonly workspaces: Accessor<Workspace[]>;
  readonly focusedClient: Accessor<Client | null>;
  readonly clients: Accessor<Client[]>;

  constructor() {
    super();

    try {
      const HyprlandModule = getHyprland();
      this.hyprland = HyprlandModule.get_default();
    } catch (error) {
      throw new Error("Hyprland not available");
    }

    this.focusedMonitor = createBinding(
      this.hyprland,
      "focused-monitor",
    )((m: any | null) => (m ? toMonitor(m, true) : null));

    this.monitors = createBinding(
      this.hyprland,
      "monitors",
    )((monitors: any[]) => monitors.map((m) => toMonitor(m, m.get_focused())));

    this.focusedWorkspace = createBinding(
      this.hyprland,
      "focused-workspace",
    )((ws: any | null) => (ws ? toWorkspace(ws, true) : null));

    this.workspaces = createBinding(
      this.hyprland,
      "workspaces",
    )((workspaces: any[]) => {
      const focused = this.hyprland.get_focused_workspace();
      return workspaces.map((ws) => toWorkspace(ws, ws === focused));
    });

    this.focusedClient = createBinding(
      this.hyprland,
      "focused-client",
    )((c: any | null) => (c ? toClient(c, true) : null));

    const getClientsList = (): Client[] => {
      const focused = this.hyprland.get_focused_client();
      return this.hyprland
        .get_clients()
        .map((c: any) => toClient(c, c === focused));
    };

    this.clients = createConnection(
      getClientsList(),
      [this.hyprland, "client-added", getClientsList],
      [this.hyprland, "client-moved", getClientsList],
      [this.hyprland, "client-removed", getClientsList],
    );
  }

  private dsp(lua: string): void {
    this.hyprland.dispatch(lua, "");
  }

  isAvailable(): boolean {
    return !!this.hyprland;
  }

  focusWorkspace(id: string | number): void {
    const ws = /^-?\d+$/.test(String(id))
      ? String(id)
      : JSON.stringify(`name:${id}`);
    this.dsp(`hl.dsp.focus({ workspace = ${ws} })`);
  }

  focusClient(address: string): void {
    if (!/^[0-9a-f]+$/i.test(address)) {
      console.error("focusClient: unexpected address", address);
      return;
    }
    this.dsp(
      // Build the selector in Lua:
      `hl.dsp.focus({ window = ("address:0x%x"):format(0x${address}) })`,
    );
  }

  matchMonitor(compositorMonitor: Monitor): Gdk.Monitor | null {
    const monitors = app.get_monitors();
    if (!monitors || monitors.length === 0) return null;

    for (let gdkmonitor of monitors) {
      if (
        compositorMonitor &&
        gdkmonitor &&
        compositorMonitor.name === gdkmonitor.get_connector()
      ) {
        return gdkmonitor;
      }
    }

    return monitors.length > 0 ? monitors[0] : null;
  }
}
