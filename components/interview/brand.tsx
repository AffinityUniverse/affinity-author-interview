import type { ReactNode } from 'react';
import { assetUrl } from '@/lib/client/navigation';
export function BrandHeader({ label = 'Interview', children }: { label?: string; children?: ReactNode }) {
return <header className="brand-header"><div className="brand-lockup"><div className="brand-seal" aria-hidden="true"><img src={assetUrl("assets/affinity-official-lockup.png")} alt=""/></div><div className="brand-title">Affinity Universe {label}</div></div>{children&&<div className="brand-header-content">{children}</div>}</header>;
}
export function PageFooter(){return <footer className="page-footer"><span>어피니티 유니버스 그림책 작가 인터뷰</span><span>© AFFINITY UNIVERSE</span></footer>;}
