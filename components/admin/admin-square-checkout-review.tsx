import Card from '@/components/ui/card'
import EmptyState from '@/components/ui/empty-state'
import { formatEventDate } from '@/lib/event-labels'

export type SquareCheckoutReviewRow = {
  id: string
  eventTitle: string
  eventStartsAt: string | null
  buyerKind: string
  expectedAmountCents: number
  squareOrderId: string
  createdAt: string
}

export default function AdminSquareCheckoutReview({
  rows,
}: {
  rows: SquareCheckoutReviewRow[]
}) {
  return (
    <section className="mb-10">
      <h2 className="text-display mb-4 text-xl font-medium">
        Square ticket payments needing review
      </h2>
      {!rows.length ? (
        <EmptyState
          title="No Square payments need review"
          description="Late Square payments on a full event appear here. Tickets are not issued and refunds are not automatic."
        />
      ) : (
        <div className="grid gap-3">
          {rows.map((row) => (
            <Card key={row.id} padding="sm">
              <p className="font-medium text-foreground">{row.eventTitle}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {row.eventStartsAt ? `${formatEventDate(row.eventStartsAt)} · ` : ''}
                {row.buyerKind === 'guest' ? 'Guest' : 'Member'} · $
                {(row.expectedAmountCents / 100).toFixed(2)}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Order {row.squareOrderId}
              </p>
            </Card>
          ))}
        </div>
      )}
    </section>
  )
}
