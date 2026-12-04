import { useEffect, useId, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

const preferenceKey = "pedagoclick.appearance";
const systemScheme = "(prefers-color-scheme: dark)";
const modes = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "system", label: "System", Icon: Monitor },
];

function apply(mode) {
  const theme = mode === "system" ? (window.matchMedia(systemScheme).matches ? "dark" : "light") : mode;
  document.documentElement.dataset.appearance = mode;
  document.documentElement.dataset.theme = theme;
  const color = document.querySelector('meta[name="theme-color"]');
  if (color?.dataset[theme]) color.content = color.dataset[theme];
}

export default function Appearance() {
  const group = useId();
  const [choice, setChoice] = useState(() => document.documentElement.dataset.appearance ?? "system");

  useEffect(() => {
    apply(choice);
    if (choice !== "system") return;
    const media = window.matchMedia(systemScheme);
    const updateSystemTheme = () => apply("system");
    media.addEventListener("change", updateSystemTheme);
    return () => media.removeEventListener("change", updateSystemTheme);
  }, [choice]);

  useEffect(() => {
    function sync(event) {
      if (event.key !== preferenceKey && event.key !== null) return;
      const stored = modes.find(({ value }) => value === event.newValue)?.value ?? "system";
      apply(stored);
      setChoice(stored);
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  function select(mode) {
    apply(mode);
    setChoice(mode);
    try { localStorage.setItem(preferenceKey, mode); } catch { /* Keep the current session's preference. */ }
  }

  return <fieldset className="appearance-control">
    <legend className="sr-only">Appearance</legend>
    {modes.map(({ value, label, Icon }) => <label key={value} className="appearance-option" title={label}>
      <input className="sr-only" type="radio" name={group} value={value}
        checked={choice === value} onChange={() => select(value)} />
      <Icon size={17} aria-hidden="true" />
      <span>{label}</span>
    </label>)}
  </fieldset>;
}
