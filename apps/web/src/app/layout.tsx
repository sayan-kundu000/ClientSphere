import type { Metadata } from 'next';
import './globals.css';
import { AppProviders } from '@/lib/auth-context';

export const metadata: Metadata = {
  title: 'ClientSphere — Enterprise CRM, Sales Pipeline & Workflow Automation',
  description:
    'Multi-tenant enterprise CRM platform for leads, contacts, companies, collaborative opportunity pipelines, workflow automation, and FastAPI sales intelligence.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <AppProviders>{children}</AppProviders>
      </body>
    </html>
  );
}
