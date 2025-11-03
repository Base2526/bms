// apps/web/app/post/[id]/page.tsx
'use client';
import React, { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import PostForm, { PostRecord } from '@/components/post/PostForm';

export default function Page(){
  const { id } = useParams<{id:string}>();
  const router = useRouter();
  const [data, setData] = useState<PostRecord|null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(()=> {
    console.log("[post/edit]");
  }, []);

  useEffect(()=> {
    (async ()=>{
      setLoading(true);
      const res = await fetch(`/api/posts/${id}`, { credentials:'include', cache:'no-store' });
      const j = await res.json();
      if(res.ok) setData(j);
      setLoading(false);
    })();
  }, [id]);

  if (loading) return null;
  return (
    <PostForm
      apiBase=""
      initialData={data!}
      onSaved={(data: any)=>{
        // router.refresh()

        console.log("[onSaved] :", data);
      }}
      title="Edit Post"
    />
  );
}
