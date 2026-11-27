export function Placeholder({ title }: { title: string }) {
  return (
    <section className="p-6">
      <h1 className="font-semibold text-2xl">{title}</h1>
    </section>
  );
}
