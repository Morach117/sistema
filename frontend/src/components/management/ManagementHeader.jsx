import '@/styles/management.css'

export default function ManagementHeader({ eyebrow, title, description, icon: Icon, children }) {
  return (
    <header className="workspace-header workspace-hero management-header">
      <div className="management-heading">
        {Icon && <span className="management-icon" aria-hidden="true"><Icon size={24} strokeWidth={1.7} /></span>}
        <div className="min-w-0">
          <p className="workspace-eyebrow">{eyebrow}</p>
          <h1 className="workspace-title">{title}</h1>
          <p className="workspace-description">{description}</p>
        </div>
      </div>
      {children && <div className="management-actions">{children}</div>}
    </header>
  )
}
