'use client';
import { Header } from '@/components/layout/header';
import { StaffManager } from '@/components/settings/staff-manager';

export default function StaffSettingsPage() {
  return (
    <div className="min-h-screen">
      <Header title="Staff & Roles" subtitle="Invite team members and manage pending invitations" />
      <div className="mx-auto max-w-5xl p-4 md:p-6"><StaffManager /></div>
    </div>
  );
}
