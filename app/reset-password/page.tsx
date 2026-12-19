import { ResetPasswordForm } from "../reset-password-form";

export const metadata = { title: "Reset password • Postdock" };

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[]; error?: string | string[] }>;
}) {
  const { token, error } = await searchParams;
  return (
    <main className="mx-auto grid min-h-svh max-w-md place-items-center px-5 py-12">
      <section className="w-full rounded-xl border bg-card p-6 shadow-xs">
        <h1 className="text-2xl font-semibold">Reset your password</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Choose a new password with 12–256 characters. Reset links are single-use and expire after 30 minutes.
        </p>
        <ResetPasswordForm
          token={typeof token === "string" ? token : ""}
          initialError={typeof error === "string" ? "This reset link is invalid or expired. Request a new one." : ""}
        />
      </section>
    </main>
  );
}
