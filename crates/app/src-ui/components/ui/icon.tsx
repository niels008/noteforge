import { iconShapes } from "../../icons";

/** A Lucide icon from the app's vetted set; decorative unless the button around it has a label. */
export const Icon = ({ name, className = "" }: { name: string; className?: string }) => (
  <svg className={`icon ${className}`} viewBox="0 0 24 24" aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: iconShapes(name) }} />
);
