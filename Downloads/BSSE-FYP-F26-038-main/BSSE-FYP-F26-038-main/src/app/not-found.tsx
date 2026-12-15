import Link from 'next/link'

export default function NotFoundPage() {
  return (
    <main className="grid min-h-screen place-items-center bg-[#f7f9fc] px-5">
      <section className="max-w-md rounded-xl border border-[#e8edf4] bg-white p-8 text-center shadow-sm">
        <p className="text-xs font-bold uppercase tracking-widest text-[#2868e8]">404 · Not found</p>
        <h1 className="mt-3 text-2xl font-semibold text-[#102a55]">We could not find that page.</h1>
        <p className="mt-2 text-sm text-[#71809a]">
          The resource does not exist or is not accessible in your current workspace.
        </p>
        <Link
          href="/dashboard"
          className="mt-6 inline-flex h-9 items-center rounded-md bg-[#2868e8] px-4 text-sm font-medium text-white"
        >
          Return to dashboard
        </Link>
      </section>
    </main>
  )
}