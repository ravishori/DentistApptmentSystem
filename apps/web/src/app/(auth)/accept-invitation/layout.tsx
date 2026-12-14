import type { Metadata } from 'next';

// The invitation link carries a secret in its fragment: never send a Referer from this page, never index it.
export const metadata: Metadata = { title: 'Accept invitation · DentalEase', referrer: 'no-referrer', robots: { index: false, follow: false } };

export default function AcceptInvitationLayout({ children }: { children: React.ReactNode }) { return children; }
