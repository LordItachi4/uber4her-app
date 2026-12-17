// A driver's selfie from the private storage bucket, through a link that works for 60 seconds.
// The storage rule (005_driver_selfies.sql) lets only the driver, admins and her riders read it.
import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';

export function Selfie({ path, name, size = 40 }: { path: string | null; name: string; size?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (path)
      supabase.storage.from('driver-selfies').createSignedUrl(path, 60).then(({ data }) => live && setUrl(data?.signedUrl ?? null));
    return () => { live = false; };
  }, [path]);
  const style = { width: size, height: size, fontSize: size * 0.36 };
  if (url) return <img className="adm-thumb" src={url} alt={`Selfie of ${name}`} style={style} />;
  const initials = name.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');
  return <span className="adm-thumb adm-thumb-initials" style={style} role="img" aria-label={path ? `Loading selfie of ${name}` : `No selfie from ${name}`}>{initials}</span>;
}
