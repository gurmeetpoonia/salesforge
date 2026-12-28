import React, { useEffect, useState } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import {
  Database, Globe, LayoutDashboard, Link2, LogOut, Mail, Settings, Users,
  Building2, Briefcase, CreditCard, Key, Webhook, Shield, BarChart3, Activity,
  Calendar, Zap, Workflow, Sparkles, Bell, Plug,
  TrendingUp, Search, Package, FileText as QuoteIcon, BookOpen, TrendingUp as AnalyticsIcon,
  UsersRound, Map, Target, DollarSign, Phone, FolderOpen, FileSignature,
  MessageCircle, Ticket, Megaphone, Heart, Brain, Ban, X, Inbox, ChevronDown,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { inboxService } from "@/services";
import "./sidebar.css";

const NAV = [
  { name: "Admin Portal", icon: Shield, path: "/admin-dashboard", adminOnly: true },
  { name: "Dashboard", icon: LayoutDashboard, path: "/dashboard" },
  { name: "Insights", icon: BarChart3, path: "/insights" },
  { name: "Leads", icon: Briefcase, path: "/leads" },
  { name: "Deals", icon: TrendingUp, path: "/deals" },
  { name: "Quotes", icon: QuoteIcon, path: "/quotes" },
  { name: "Products", icon: Package, path: "/products" },
  { name: "Playbooks", icon: BookOpen, path: "/playbooks" },
  { name: "Analytics", icon: AnalyticsIcon, path: "/analytics" },
  { name: "Activities", icon: Activity, path: "/activities" },
  { name: "Calendar", icon: Calendar, path: "/calendar" },
  { name: "Organizations", icon: Building2, path: "/organizations" },
  { name: "Contacts", icon: UsersRound, path: "/contacts" },
  { name: "Territories", icon: Map, path: "/territories" },
  { name: "Monitoring", icon: Activity, path: "/monitoring", collapsible: true, children: [
    { name: "Overview", icon: Activity, path: "/monitoring" },
    { name: "API Performance", icon: AnalyticsIcon, path: "/monitoring/performance" },
  ] },
  { name: "Sales", icon: null, children: [
    { name: "Quotas", icon: Target, path: "/quotas" },
    { name: "Commissions", icon: DollarSign, path: "/commissions" },
  ]},
  { name: "Calls", icon: Phone, path: "/calls" },
  { name: "Documents", icon: FolderOpen, path: "/documents" },
  { name: "Contracts", icon: FileSignature, path: "/contracts" },
  { name: "Searches", icon: Search, path: null, children: [
    { name: "Email", icon: Mail, path: "/tools/email" },
    { name: "Domain", icon: Globe, path: "/tools/domain" },
    { name: "Database", icon: Database, path: "/tools/database" },
    { name: "Social URL", icon: Link2, path: "/tools/url" },
  ]},
  { name: "Automation", icon: null, children: [
    { name: "Sequences", icon: Workflow, path: "/sequences" },
    { name: "Workflows", icon: Zap, path: "/workflows" },
    { name: "Templates", icon: Mail, path: "/templates" },
    { name: "Custom fields", icon: Sparkles, path: "/custom-fields" },
  ]},
  { name: "Support", icon: null, children: [
    { name: "Tickets", icon: Ticket, path: "/tickets" },
    { name: "Surveys", icon: MessageCircle, path: "/surveys" },
    { name: "Knowledge base", icon: BookOpen, path: "/kb" },
  ]},
  { name: "Marketing", icon: null, children: [
    { name: "Campaigns", icon: Megaphone, path: "/campaigns" },
    { name: "Inbox", icon: Inbox, path: "/inbox" },
    { name: "Health scores", icon: Heart, path: "/health-scores" },
    { name: "AI insights", icon: Brain, path: "/ai-insights" },
  ]},
  { name: "Team", icon: Users, path: "/team" },
  { name: "Billing", icon: CreditCard, path: "/billing" },
  { name: "Developer", icon: null, children: [
    { name: "API keys", icon: Key, path: "/api-keys" },
    { name: "Webhooks", icon: Webhook, path: "/webhooks" },
    { name: "Integrations", icon: Plug, path: "/integrations" },
  ]},
  { name: "Account", icon: null, children: [
    { name: "Usage", icon: Activity, path: "/usage" },
    { name: "Changelog", icon: Sparkles, path: "/changelog" },
    { name: "Notifications", icon: Bell, path: "/notifications-prefs" },
    { name: "Data & privacy", icon: Shield, path: "/data" },
  ]},
  { name: "Audit log", icon: Shield, path: "/audit", adminOnly: true },
  { name: "Suppression list", icon: Ban, path: "/settings/suppressions" },
  { name: "Settings", icon: Settings, path: "/settings" },
];

const Sidebar = ({ isMobileOpen, onMobileClose }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout, isAdmin } = useAuth();
  const [isExpanded, setIsExpanded] = useState(
  location.pathname === "/monitoring"
);

useEffect(() => {
  setIsExpanded(location.pathname === "/monitoring");
}, [location.pathname]);
  const [inboxUnread, setInboxUnread] = useState(0);
  const [openGroups, setOpenGroups] = useState(() => ({
    Monitoring: location.pathname.startsWith("/monitoring"),
  }));

  useEffect(() => {
    if (location.pathname.startsWith("/monitoring")) {
      setOpenGroups((prev) => (prev.Monitoring ? prev : { ...prev, Monitoring: true }));
    }
  }, [location.pathname]);

  // Unread replies badge on the Inbox menu item. Refreshes every minute and
  // whenever the Inbox page reports a change (window event "inbox:changed").
  useEffect(() => {
    if (!user) return undefined;
    let cancelled = false;
    const refresh = async () => {
      try {
        const data = await inboxService.summary();
        if (!cancelled) setInboxUnread(Number(data?.summary?.unread) || 0);
      } catch {
        /* the badge is optional, ignore errors */
      }
    };
    refresh();
    const timer = setInterval(refresh, 60000);
    window.addEventListener("inbox:changed", refresh);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("inbox:changed", refresh);
    };
  }, [user]);

  const handleLogout = async () => {
    await logout();
    navigate("/login", { replace: true });
  };

  const handleNavClick = (path) => {
    if (path) {
      navigate(path);
      if (onMobileClose) onMobileClose();
    }
  };

  const userInitial = user?.name?.trim().charAt(0).toUpperCase() || "U";
  const visibleNav = NAV.filter((item) =>
    item.path === "/monitoring"
      ? ["OWNER", "ADMIN"].includes(user?.role)
      : !item.adminOnly || isAdmin
  );

  const sidebarContent = (
    <>
      {/* App Branding / Logo Box */}
      <Link to="/dashboard" onClick={() => onMobileClose && onMobileClose()}>
        <div className="mb-6 flex items-center gap-3 rounded-2xl bg-white px-3 py-3 shadow-sm transition-colors duration-300 dark:bg-gray-900">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-teal-500 text-lg font-bold text-white shadow-lg shadow-teal-500/30">
            U
          </div>
          {(isExpanded || isMobileOpen) && (
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                UptoSkills
              </p>
              <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                Lead intelligence suite
              </p>
            </div>
          )}
        </div>
      </Link>

      {/* Navigation List */}
      <nav className="flex flex-1 flex-col gap-1">
        {visibleNav.map((item) => {
          if (item.collapsible && item.children) {
            const isOpen = Boolean(openGroups[item.name]);
            const isGroupActive =
              location.pathname === item.path ||
              item.children.some((child) => location.pathname === child.path);
            const handleGroupClick = () => {
              if (location.pathname === item.path && isOpen) {
                setOpenGroups((prev) => ({ ...prev, [item.name]: false }));
              } else {
                setOpenGroups((prev) => ({ ...prev, [item.name]: true }));
                if (item.path) navigate(item.path);
              }
            };
            return (
              <div key={item.name}>
                <button
                  type="button"
                  onClick={handleGroupClick}
                  className={`group relative flex w-full items-center rounded-2xl px-4 py-3 text-sm font-medium transition-colors duration-300 ${
                    isExpanded || isMobileOpen ? "justify-start" : "justify-center"
                  } ${
                    isGroupActive
                      ? "bg-teal-50 text-teal-700 shadow-sm dark:bg-teal-500/10 dark:text-teal-300"
                      : "text-gray-600 hover:bg-white hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-700"
                  }`}
                  title={isExpanded || isMobileOpen ? undefined : item.name}
                >
                  {item.icon && (
                    <item.icon className={`h-5 w-5 shrink-0 ${isExpanded || isMobileOpen ? "mr-3" : ""}`} />
                  )}
                  {(isExpanded || isMobileOpen) && (
                    <>
                      <span className="truncate">{item.name}</span>
                      <ChevronDown
                        className={`ml-auto h-4 w-4 shrink-0 transition-transform duration-200 ${isOpen ? "rotate-180" : ""}`}
                      />
                    </>
                  )}
                </button>
                {isOpen && (isExpanded || isMobileOpen) && (
                  <div className="ml-5 mt-1 flex flex-col gap-1 border-l border-gray-300 pl-3 dark:border-gray-700">
                    {item.children.map((child) => {
                      const isActive = location.pathname === child.path;
                      return (
                        <button
                          key={child.path}
                          type="button"
                          onClick={() => handleNavClick(child.path)}
                          className={`group relative flex w-full items-center justify-start rounded-xl px-3 py-2 text-sm font-medium transition-colors duration-200 ${
                            isActive
                              ? "bg-teal-50 text-teal-700 shadow-sm dark:bg-teal-500/10 dark:text-teal-300"
                              : "text-gray-600 hover:bg-white hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-700"
                          }`}
                        >
                          {child.icon && <child.icon className="mr-2 h-4 w-4 shrink-0" />}
                          <span className="truncate">{child.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }
          if (item.children) {
            return (
              <div key={item.name}>
                <div
                  className={`mt-3 flex w-full items-center rounded-2xl px-4 py-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 ${
                    isExpanded || isMobileOpen ? "justify-start" : "justify-center"
                  }`}
                >
                  {item.name}
                </div>
                {item.children.map((child) => {
                  const isActive = location.pathname === child.path;
                  return (
                    <button
                      key={child.path}
                      type="button"
                      onClick={() => handleNavClick(child.path)}
                      className={`group relative flex w-full items-center rounded-2xl px-4 py-2 text-sm font-medium transition-colors duration-300 ${
                        isExpanded || isMobileOpen ? "justify-start" : "justify-center"
                      } ${
                        isActive
                          ? "bg-teal-50 text-teal-700 shadow-sm dark:bg-teal-500/10 dark:text-teal-300"
                          : "text-gray-600 hover:bg-white hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-700"
                      }`}
                    >
                      {child.icon && (
                        <child.icon className={`h-4 w-4 shrink-0 ${isExpanded || isMobileOpen ? "mr-2" : ""}`} />
                      )}
                      {(isExpanded || isMobileOpen) && <span className="truncate">{child.name}</span>}
                      {child.path === "/inbox" && inboxUnread > 0 &&
                        ((isExpanded || isMobileOpen) ? (
                          <span className="ml-auto inline-flex min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white">
                            {inboxUnread > 99 ? "99+" : inboxUnread}
                          </span>
                        ) : (
                          <span className="absolute right-2 top-1.5 h-2.5 w-2.5 rounded-full bg-red-500" />
                        ))}
                    </button>
                  );
                })}
              </div>
            );
          }
          if (item.path === "/monitoring") {
  const active = location.pathname === "/monitoring";
  const currentView =
    new URLSearchParams(location.search).get("view");

  return (
    <div key={item.path}>
      <button
        type="button"
        onClick={() => handleNavClick("/monitoring")}
        title="Monitoring"
        className={`flex w-full items-center rounded-xl px-4 py-3 text-sm font-medium ${
          isExpanded || isMobileOpen
            ? "justify-start gap-3"
            : "justify-center"
        } ${
          active
            ? "bg-teal-50 text-teal-700 dark:bg-indigo-900/60 dark:text-white"
            : "text-gray-600 dark:text-gray-300"
        }`}
      >
        <Activity className="h-5 w-5 shrink-0" />
        {(isExpanded || isMobileOpen) && (
          <span>Monitoring</span>
        )}
      </button>

      {active && (isExpanded || isMobileOpen) && (
        <div className="ml-6 mt-1 border-l-2 border-indigo-500/40 pl-3">
          {[
            "Logs",
            "Error Tracking",
            "Health Check",
            "Performance",
            "Messages"
          ].map((view) => (
            <button
              key={view}
              type="button"
              onClick={() =>
                handleNavClick(
                  "/monitoring?view=" +
                  encodeURIComponent(view)
                )
              }
              className={`block w-full rounded-lg px-3 py-2.5 text-left text-sm ${
                currentView === view
                  ? "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/50 dark:text-white"
                  : "text-gray-600 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-700"
              }`}
            >
              {view}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
          const isActive = location.pathname === item.path;
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => handleNavClick(item.path)}
              className={`group relative flex w-full items-center rounded-2xl px-4 py-3 text-sm font-medium transition-colors duration-300 ${
                isExpanded || isMobileOpen || location.pathname === "/monitoring" ? "justify-start" : "justify-center"
              } ${
                isActive
                  ? "bg-teal-50 text-teal-700 shadow-sm dark:bg-teal-500/10 dark:text-teal-300"
                  : "text-gray-600 hover:bg-white hover:text-gray-900 dark:text-gray-300 dark:hover:bg-gray-700"
              }`}
              title={isExpanded || isMobileOpen ? undefined : item.name}
            >
              {item.icon && <item.icon className={`h-5 w-5 shrink-0 ${isExpanded || isMobileOpen ? "mr-3" : ""}`} />}
              {(isExpanded || isMobileOpen) && <span className="truncate">{item.name}</span>}
              {item.path === "/inbox" && inboxUnread > 0 &&
                ((isExpanded || isMobileOpen) ? (
                  <span className="ml-auto inline-flex min-w-[20px] items-center justify-center rounded-full bg-red-500 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white">
                    {inboxUnread > 99 ? "99+" : inboxUnread}
                  </span>
                ) : (
                  <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-red-500" />
                ))}
              {isActive && (isExpanded || isMobileOpen) && !(item.path === "/inbox" && inboxUnread > 0) && (
                <span className="ml-auto h-2.5 w-2.5 rounded-full bg-teal-500 dark:bg-teal-400" />
              )}
            </button>
          );
        })}
      </nav>

      {/* User Footer Section */}
      <div className="mt-6 border-t border-gray-200 pt-4 transition-colors duration-300 dark:border-gray-700">
        <Link to="/settings" onClick={() => onMobileClose && onMobileClose()}>
          <div
            className={`mb-3 flex items-center rounded-2xl bg-white px-3 py-3 shadow-sm transition-colors duration-300 dark:bg-gray-900 ${
              isExpanded || isMobileOpen ? "justify-start" : "justify-center"
            }`}
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-500 text-sm font-semibold text-white">
              {userInitial}
            </div>
            {(isExpanded || isMobileOpen) && (
              <div className="ml-3 min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
                  {user?.name || "Account"}
                </p>
                <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                  {user?.role || "Member"}
                </p>
              </div>
            )}
          </div>
        </Link>
        <button
          type="button"
          onClick={handleLogout}
          className={`flex w-full items-center rounded-2xl px-3 py-2 text-sm text-gray-600 hover:bg-white hover:text-red-500 dark:text-gray-300 dark:hover:bg-gray-700 ${
            isExpanded || isMobileOpen ? "justify-start" : "justify-center"
          }`}
        >
          <LogOut className={`h-4 w-4 ${isExpanded || isMobileOpen ? "mr-2" : ""}`} />
          {(isExpanded || isMobileOpen) && "Sign out"}
        </button>
      </div>
    </>
  );

  return (
    <>
      {/* Desktop Hover-Expand Sidebar */}
      <aside
        onMouseEnter={() => setIsExpanded(true)}
        onMouseLeave={() =>
  setIsExpanded(location.pathname === "/monitoring")
}
        className={`sidebar-scroll hidden h-full shrink-0 overflow-y-auto border-r border-gray-200 bg-gray-100/95 px-3 py-4 shadow-xl transition-all duration-300 dark:border-gray-700 dark:bg-gray-800/95 dark:shadow-black/30 md:flex md:flex-col ${
          isExpanded || location.pathname === "/monitoring"
  ? "w-72"
  : "w-24"
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Mobile Backdrop & Drawer */}
      {isMobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm transition-opacity"
            onClick={onMobileClose}
            aria-hidden="true"
          />
          <aside className="sidebar-scroll relative z-10 flex h-full w-72 flex-col overflow-y-auto border-r border-gray-200 bg-gray-100 px-3 py-4 shadow-2xl transition-all dark:border-gray-700 dark:bg-gray-800">
            <button
              type="button"
              onClick={onMobileClose}
              className="absolute right-3 top-3 inline-flex h-8 w-8 items-center justify-center rounded-xl bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300"
              aria-label="Close sidebar"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
};

export default Sidebar;
