'use client';

import { Button } from '@/components/ui/button';

export default function ErrorPage({ retry }: { retry: () => void }) {
  return (
    <main className="grid min-h-screen place-items-center px-4">
      <div className="max-w-sm text-center" role="alert">
        <h1 className="text-xl font-semibold">This page could not be loaded</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          Something went wrong on our side. Wait a moment and try again.
        </p>
        <Button onClick={retry} className="mt-5">
          Try again
        </Button>
      </div>
    </main>
  );
}
