'use client';

import { useParams } from 'next/navigation';
import { GroupDetail } from '../../../../components/group-detail';

export default function GroupPage() {
  const { id = '' } = useParams<{ id: string }>();
  return <GroupDetail id={id} />;
}
