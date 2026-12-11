"use client";

import { useState, type ReactNode } from "react";

/** One tab per child; the panels are rendered on the server. */
export default function KidTabs({
  tabs,
  children,
}: {
  tabs: { id: string; label: string; alert: number }[];
  children: ReactNode[];
}) {
  const [active, setActive] = useState(0);
  return (
    <>
      <div className="tabs" role="tablist">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`tab-${tab.id}`}
            aria-controls={`panel-${tab.id}`}
            aria-selected={index === active}
            className="tab"
            onClick={() => setActive(index)}
          >
            {tab.label}
            {tab.alert > 0 ? (
              <span className="tab-alert" aria-label={`${tab.alert} missing`}>
                {tab.alert}
              </span>
            ) : null}
          </button>
        ))}
      </div>
      {children.map((panel, index) => (
        <div
          key={tabs[index].id}
          role="tabpanel"
          id={`panel-${tabs[index].id}`}
          aria-labelledby={`tab-${tabs[index].id}`}
          hidden={index !== active}
        >
          {panel}
        </div>
      ))}
    </>
  );
}
