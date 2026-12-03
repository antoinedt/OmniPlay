import type { Tab } from "../App.js";
import { Icon, type IconName } from "./Icon.js";

export const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: "home", label: "Home", icon: "home" },
  { id: "folders", label: "Folders", icon: "folder" },
  { id: "tv", label: "TV", icon: "tv" },
  { id: "audio", label: "Audio", icon: "headphones" },
  { id: "downloads", label: "Downloads", icon: "download" },
  { id: "settings", label: "Settings", icon: "settings" }
];

/** The side menu: icons only (the name shows on hover); the same places as on Android. */
export default function Sidebar({ active, onSelect }: { active: Tab; onSelect: (t: Tab) => void }) {
  return (
    <nav className="sidebar">
      <div className="sidebar-title" title="OmniPlay"><img className="sidebar-logo" src="./omniplay.svg" alt="OmniPlay" /></div>
      {TABS.map((item) => (
        <button
          key={item.id}
          className={`sidebar-item${active === item.id ? " active" : ""}`}
          onClick={() => onSelect(item.id)}
          title={item.label}
          aria-label={item.label}
          aria-current={active === item.id ? "page" : undefined}
        >
          <span className="sidebar-icon">
            <Icon name={item.icon} size={24} />
          </span>
        </button>
      ))}
    </nav>
  );
}
