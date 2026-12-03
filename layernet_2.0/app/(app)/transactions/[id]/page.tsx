import type { Metadata } from "next";
import TransactionResult from "@/components/result/TransactionResult";

export const metadata: Metadata = { title: "Transaction result" };

export default async function TransactionResultPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  return <TransactionResult key={id} id={id} justSaved={query.saved === "1"} />;
}
