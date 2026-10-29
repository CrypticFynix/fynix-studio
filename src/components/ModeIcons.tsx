import type { ReactNode, SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement>

function Icon({ children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden {...props}>
      {children}
    </svg>
  )
}

export function ObjectModeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3.2 20.2 8v8L12 20.8 3.8 16V8L12 3.2Z" />
      <path d="M12 12.2 20.2 8M12 12.2 3.8 8M12 12.2v8.6" />
    </Icon>
  )
}

export function AutoModeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 4.2 18.6 8v6.2L12 18.2 5.4 14.2V8L12 4.2Z" />
      <path d="M12 11.1 18.6 8M12 11.1 5.4 8M12 11.1v7.1" />
      <path d="M18.2 4.2 19.1 6.1 21 7l-1.9.9-.9 1.9-.9-1.9L15.4 7l1.9-.9.9-1.9Z" fill="currentColor" stroke="none" />
    </Icon>
  )
}

export function VertexModeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3.2 20.2 8v8L12 20.8 3.8 16V8L12 3.2Z" />
      <path d="M12 12.2 20.2 8M12 12.2 3.8 8M12 12.2v8.6" />
      <circle cx="12" cy="3.2" r="1.35" fill="currentColor" stroke="none" />
      <circle cx="20.2" cy="8" r="1.35" fill="currentColor" stroke="none" />
      <circle cx="3.8" cy="8" r="1.35" fill="currentColor" stroke="none" />
      <circle cx="12" cy="20.8" r="1.35" fill="currentColor" stroke="none" />
    </Icon>
  )
}

export function EdgeModeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3.2 20.2 8v8L12 20.8 3.8 16V8L12 3.2Z" opacity="0.45" />
      <path d="M12 12.2 3.8 8M12 12.2v8.6" opacity="0.45" />
      <path d="M12 3.2 20.2 8 12 12.2 12 3.2" strokeWidth="2.6" />
    </Icon>
  )
}

export function FaceModeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 3.2 20.2 8v8L12 20.8 3.8 16V8L12 3.2Z" />
      <path d="M12 12.2 3.8 8M12 12.2v8.6" opacity="0.55" />
      <path d="M12 3.2 20.2 8 12 12.2Z" fill="currentColor" stroke="none" opacity="0.85" />
    </Icon>
  )
}

export function ExtrudeFaceIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 16.5 12 20.2 19.5 16.5 12 12.8 4.5 16.5Z" />
      <path d="M4.5 16.5V13.2L12 16.8 19.5 13.2V16.5" opacity="0.7" />
      <path d="M8 9.2 12 11.2 16 9.2 12 7.2 8 9.2Z" fill="currentColor" stroke="none" />
      <path d="M12 4.2v4.6" strokeWidth="1.8" />
      <path d="M10.1 5.8 12 3.6 13.9 5.8" strokeWidth="1.8" />
    </Icon>
  )
}
