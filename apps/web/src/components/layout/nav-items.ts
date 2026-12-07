import type { Route } from 'next';
import {
  LayoutDashboard, Calendar, Users, Receipt, Stethoscope,
  MessageCircle, BarChart2, Settings, Building2,
} from 'lucide-react';
import { hasPermission, type Permission } from '@/lib/permissions';

/** Single source for the sidebar and the command palette (so both always list the same destinations). */
export interface NavItem { href: Route; label: string; icon: typeof LayoutDashboard; /** Hide the entry from roles without this permission (only where the API refuses the page's data for them). */ requires?: Permission }
export const NAV: NavItem[] = [
  { href: '/dashboard',    label: 'Dashboard',    icon: LayoutDashboard, requires: 'analytics:read' },
  { href: '/appointments', label: 'Appointments',  icon: Calendar },
  { href: '/patients',     label: 'Patients',      icon: Users, requires: 'patients:read' },
  { href: '/treatments',   label: 'Treatments',    icon: Stethoscope, requires: 'treatments:read' },
  { href: '/billing',      label: 'Billing',       icon: Receipt, requires: 'billing:read' },
  { href: '/clinic',       label: 'Clinic Mgmt',   icon: Building2 },
  { href: '/whatsapp',     label: 'WhatsApp',      icon: MessageCircle },
  { href: '/analytics',    label: 'Reports',       icon: BarChart2, requires: 'analytics:read' },
  { href: '/settings',     label: 'Settings',      icon: Settings },
];

/**
 * The destinations a role should be offered. Billing, Patients and Treatments are filtered (Treatments: clinical, `treatments:read` is dentist-only under SEC-02, so receptionists, assistants and administrators are not offered it; the API refuses every `/patients` read without `patients:read`, so an assistant would only see errors): every `/billing` route requires `billing:read`
 * (class-level guard), so the page cannot load anything for a role without it. Other pages stay listed because their
 * reads are not permission-guarded by the API (see PFSR L3 / security review P5); hiding them is a policy decision.
 */
export const navFor = (role?: string | null): NavItem[] => NAV.filter((n) => !n.requires || hasPermission(role, n.requires));
