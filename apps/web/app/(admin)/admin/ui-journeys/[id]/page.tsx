import JourneyReviewClient from "../JourneyReviewClient";

export default async function UiJourneyDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return <JourneyReviewClient id={(await params).id} />;
}
