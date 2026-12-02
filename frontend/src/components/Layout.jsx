import { Link, useLocation } from 'react-router';
import { Activity, PanelLeft, CircleUserRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { sectors } from '../config/navigation';
import { Glyph } from './UI';

export function Layout({ sector, items, activePath, topbarTitle, children }) {
  const cfg = sectors[sector];
  const [mobileMenu, setMobileMenu] = useState(false);
  const sidebar = useRef(null);
  const trigger = useRef(null);
  const location = useLocation();
  const clinical = sector === 'enfermagem' || sector === 'medico';
  const shellClass = sector === 'recepcao' ? 'reception-shell' : clinical ? 'clinical-shell' : sector === 'admin' ? 'admin-shell' : '';
  useEffect(() => {
    if (!mobileMenu) return;
    sidebar.current.querySelector('.nav a')?.focus();
    const mobile = window.matchMedia('(max-width: 690px)');
    const closeOnDesktop = event => { if (!event.matches) setMobileMenu(false); };
    mobile.addEventListener('change', closeOnDesktop);
    return () => mobile.removeEventListener('change', closeOnDesktop);
  }, [mobileMenu]);

  function closeMenu() {
    if (!mobileMenu) return;
    setMobileMenu(false);
    trigger.current?.focus();
  }

  function handleMenuKey(event) {
    if (!mobileMenu) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
    }
    if (event.key === 'Tab') {
      const links = sidebar.current.querySelectorAll('a');
      const first = links[0];
      const last = links[links.length - 1];
      if (document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
  }

  return <div className={`app-shell ${shellClass}`.trim()} lang={shellClass ? 'pt-BR' : undefined} onKeyDown={handleMenuKey}>
    {mobileMenu && <div className="scrim" onClick={closeMenu} />}
    <aside ref={sidebar} className={`sidebar ${mobileMenu?'sidebar--open':''}`}>
      <Link to={cfg.start} className="brand" onClick={closeMenu}>
        <span className="brand-mark"><Activity size={23} strokeWidth={1.8} /></span>
        <span className="brand-words"><strong>Sistema Rita</strong><small>{cfg.subtitle}</small></span>
      </Link>
      <nav id="sector-navigation" className="nav" aria-label={`Navegação - ${cfg.label}`}>
        {items.map(item=><Link onClick={closeMenu} key={item.path} to={item.path} aria-current={item.path === activePath ? 'page' : undefined}
          className={`nav-link ${item.path === activePath ? 'is-active' : ''}`}>
          <Glyph name={item.menu.icon} size={18}/><span>{item.menu.label}</span>
        </Link>)}
        {import.meta.env.DEV && <Link className="nav-link" to="/" onClick={closeMenu}>Trocar setor da prévia</Link>}
      </nav>
      <div className="sidebar-foot"><span className="sidebar-foot-dot"/>Tecnologia a serviço do cuidado.</div>
    </aside>
    <div className="page-column">
      <header className="topbar"><button ref={trigger} onClick={() => mobileMenu ? closeMenu() : setMobileMenu(true)} className="menu-trigger" tabIndex={mobileMenu ? -1 : undefined} aria-expanded={mobileMenu} aria-controls="sector-navigation" aria-label={mobileMenu ? 'Fechar navegação' : 'Abrir navegação'}><PanelLeft size={22}/></button>
        <span className="topbar-section">{topbarTitle ?? cfg.label}</span>
        <div className="topbar-user"><CircleUserRound size={24}/><span>{cfg.role}<small>{cfg.subtitle}</small></span></div>
      </header>
      <main className="page-content" key={location.pathname} inert={mobileMenu}>{children}</main>
    </div>
  </div>;
}
