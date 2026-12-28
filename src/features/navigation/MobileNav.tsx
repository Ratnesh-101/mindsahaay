import React from "react";
import { getNavItemsForRole } from "./Sidebar";
import Icon from "../../shared/ui/Icon";

interface MobileNavProps {
  active: string;
  setActive: (v: string) => void;
  userRole?: string | null;
  role?: string | null;
}

export default function MobileNav({ active, setActive, userRole, role }: MobileNavProps) {
  const effectiveRole = userRole ?? role ?? null;
  const items = getNavItemsForRole(effectiveRole);

  const handleNavClick = (id: string) => {
    setActive(id);
  };

  // Display top key mobile actions with >= 24px targets (WCAG 2.2 AA)
  const mobileItems = items.slice(0, 5);

  return (
    <nav className="mobile-bottom-nav" aria-label="Mobile Navigation">
      {mobileItems.map((item) => {
        const isActive = active === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className={isActive ? "mobile-nav-item active" : "mobile-nav-item"}
            onClick={() => handleNavClick(item.id)}
            aria-label={item.label}
            aria-current={isActive ? "page" : undefined}
            style={{ minHeight: "44px", minWidth: "44px" }}
          >
            <Icon name={item.icon} size={18} />
            <span>{item.label.split(" ")[0]}</span>
          </button>
        );
      })}
    </nav>
  );
}
