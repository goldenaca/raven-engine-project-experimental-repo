import ravenImg from "@/assets/raven.png";

interface RavenLogoProps {
  className?: string;
}

export default function RavenLogo({ className = "h-8 w-8" }: RavenLogoProps) {
  return (
    <img
      src={ravenImg}
      alt="RAVEN-ENGINE"
      className={className}
      draggable={false}
    />
  );
}
