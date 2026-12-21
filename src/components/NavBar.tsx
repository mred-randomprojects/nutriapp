import { useLocation, useNavigate } from "react-router-dom";
import {
  UtensilsCrossed,
  BookOpen,
  CalendarDays,
  TrendingUp,
  Users,
  CircleUserRound,
  Plus,
} from "lucide-react";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { path: "/foods", label: "Foods", shortcut: "1", icon: UtensilsCrossed },
  { path: "/log", label: "Log", shortcut: "2", icon: BookOpen },
  { path: "/plans", label: "Plans", shortcut: "3", icon: CalendarDays },
  { path: "/trend", label: "Trend", shortcut: "4", icon: TrendingUp },
  { path: "/profiles", label: "Profiles", shortcut: "5", icon: Users },
  { path: "/account", label: "Account", shortcut: "6", icon: CircleUserRound },
] as const;

interface NavBarProps {
  /** The big Add in the middle: write what you ate, as text. */
  onAdd: () => void;
}

export function NavBar({ onAdd }: NavBarProps) {
  const location = useLocation();
  const navigate = useNavigate();

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 border-t bg-card">
      <div className="mx-auto flex max-w-lg">
        {NAV_ITEMS.map((item, index) => {
          const isActive =
            location.pathname === item.path ||
            location.pathname.startsWith(item.path + "/");
          const tab = (
            <button
              key={item.path}
              onClick={() => {
                if (isActive) return;
                navigate(item.path);
              }}
              aria-label={`${item.label} (${item.shortcut})`}
              className={cn(
                "flex flex-1 flex-col items-center gap-1 py-2 text-xs transition-colors",
                isActive
                  ? "text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <item.icon className="h-5 w-5" />
              <span className="flex items-baseline gap-1">
                <span>{item.label}</span>
                <span className="hidden text-[10px] leading-none opacity-70 sm:inline">
                  {item.shortcut}
                </span>
              </span>
            </button>
          );
          if (index !== 2) return tab;
          return [
            tab,
            <div key="add" className="flex flex-1 items-start justify-center">
              <button
                onClick={onAdd}
                aria-label="Add: write what you ate (N, or Space on the log)"
                className="-mt-5 flex h-16 w-16 flex-col items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg ring-4 ring-card"
              >
                <Plus className="h-7 w-7" />
                <span className="text-[11px] font-medium leading-none">Add</span>
              </button>
            </div>,
          ];
        })}
      </div>
    </nav>
  );
}
