import type { ReactNode, SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement>

/** Shared isometric cube. Every selection icon uses these coordinates and this viewBox. */
export const ISO_CUBE_VIEWBOX = '0 0 24 24'
export const ISO_CUBE_SHELL = 'M12 3.2 20.2 8v8L12 20.8 3.8 16V8L12 3.2Z'
export const ISO_CUBE_INNER = 'M12 12.2 20.2 8M12 12.2 3.8 8M12 12.2v8.6'
export const ISO_CUBE_VERTEX = { x: 12, y: 3.2 }
export const ISO_CUBE_EDGE = 'M12 3.2 20.2 8'
export const ISO_CUBE_FACE = 'M12 3.2 20.2 8 12 12.2 3.8 8Z'
export const ISO_CUBE_FACES = [
  'M12 3.2 20.2 8 12 12.2 3.8 8Z',
  'M3.8 8 12 12.2 12 20.8 3.8 16Z',
  'M20.2 8 20.2 16 12 20.8 12 12.2Z',
] as const
export const ISO_CUBE_VERTICES = [
  { x: 12, y: 3.2 },
  { x: 20.2, y: 8 },
  { x: 20.2, y: 16 },
  { x: 12, y: 20.8 },
  { x: 3.8, y: 16 },
  { x: 3.8, y: 8 },
  { x: 12, y: 12.2 },
] as const

export type ModeIconKind = 'object' | 'auto' | 'vertex' | 'edge' | 'face'

export function modeIconGeometry(kind: ModeIconKind) {
  return {
    kind,
    viewBox: ISO_CUBE_VIEWBOX,
    shell: ISO_CUBE_SHELL,
    inner: ISO_CUBE_INNER,
  }
}

function Icon({ children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg viewBox={ISO_CUBE_VIEWBOX} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden {...props}>
      {children}
    </svg>
  )
}

function CubeWire({ faint = false }: { faint?: boolean }) {
  return (
    <>
      <path d={ISO_CUBE_SHELL} opacity={faint ? 0.35 : 1} />
      <path d={ISO_CUBE_INNER} opacity={faint ? 0.35 : 1} />
    </>
  )
}

export function EditModeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d={ISO_CUBE_SHELL} />
      <path d={ISO_CUBE_INNER} />
      {ISO_CUBE_VERTICES.map((vertex) => (
        <circle key={`${vertex.x}-${vertex.y}`} cx={vertex.x} cy={vertex.y} r="1.15" fill="currentColor" stroke="none" />
      ))}
    </Icon>
  )
}

export function ObjectModeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <CubeWire />
    </Icon>
  )
}

export function AutoModeIcon(props: IconProps) {
  return (
    <Icon {...props} stroke="#5c6573">
      {ISO_CUBE_FACES.map((face, index) => (
        <path key={face} d={face} fill={['#d5dbe3', '#aeb6c2', '#8b93a1'][index]} stroke="none" />
      ))}
      <path d={ISO_CUBE_SHELL} stroke="#5c6573" />
      <path d={ISO_CUBE_INNER} stroke="#5c6573" />
      {ISO_CUBE_VERTICES.map((vertex) => (
        <circle key={`${vertex.x}-${vertex.y}`} cx={vertex.x} cy={vertex.y} r="1.15" fill="#2c3340" stroke="none" />
      ))}
    </Icon>
  )
}

export function VertexModeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <CubeWire faint />
      <circle cx={ISO_CUBE_VERTEX.x} cy={ISO_CUBE_VERTEX.y} r="1.7" fill="currentColor" stroke="none" />
    </Icon>
  )
}

export function EdgeModeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <CubeWire faint />
      <path d={ISO_CUBE_EDGE} strokeWidth="2.8" />
    </Icon>
  )
}

export function FaceModeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <CubeWire faint />
      <path d={ISO_CUBE_FACE} fill="currentColor" stroke="none" />
    </Icon>
  )
}

export function DrawModeIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M13.2 3.8 19.4 10 9.6 19.8 3.6 20.4 4.2 14.4Z" />
      <path d="M11.6 5.4 17.6 11.4" />
    </Icon>
  )
}

export function LineToolIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 17.5 17.5 5" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="5" cy="17.5" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="17.5" cy="5" r="1.3" fill="currentColor" stroke="none" />
    </Icon>
  )
}

export function FreehandToolIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M4.5 15.5c2-3 3.2-1.2 4.4-3.2 1.2-2 1.6-3.6 3.2-3.2 1.8.4 1.2 3.2 3 3.4 1.6.2 2.2-2.2 4.2-3.2" strokeWidth="2" strokeLinecap="round" />
    </Icon>
  )
}

export function RectangleToolIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="5" y="6" width="14" height="12" rx="1.2" strokeWidth="2" />
    </Icon>
  )
}

export function CircleToolIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <circle cx="12" cy="12" r="6.5" strokeWidth="2" />
      <circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none" />
    </Icon>
  )
}

export function ArcToolIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M6 16.5a7 7 0 0 1 12-5" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="6" cy="16.5" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="12" cy="7.2" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="18" cy="11.5" r="1.2" fill="currentColor" stroke="none" />
    </Icon>
  )
}

export function PolygonToolIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M12 4.5 19 9.2 16.4 18.2 7.6 18.2 5 9.2Z" strokeWidth="2" />
    </Icon>
  )
}

export function TranslateToolIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <CubeWire faint />
      <path d="M12 13.6V6.4" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M9.3 8.6 12 5.2 14.7 8.6" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </Icon>
  )
}

export function RotateToolIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <CubeWire faint />
      <path d="M16.6 6.6a6.4 6.4 0 1 1-4.8-2.9" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M11.2 2.2 12.2 5.5 15.2 4.3" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </Icon>
  )
}

export function ScaleToolIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <CubeWire faint />
      <path d="M12 11.4V7.2M12 11.4l3.2-1.7M12 11.4 8.8 9.7" strokeWidth="2" strokeLinecap="round" />
      <path d="M10.4 7.6 12 5.4 13.6 7.6M14.2 8.6 16.6 9.8 15.2 11.8M9.8 8.6 7.4 9.8 8.8 11.8" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="12.2" r="1.15" fill="currentColor" stroke="none" />
    </Icon>
  )
}

export function FillFaceIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <CubeWire faint />
      <path d={ISO_CUBE_FACE} fill="currentColor" stroke="none" opacity="0.9" />
      <path d="M7.2 15.2 12 17.8 16.8 15.2" strokeWidth="1.7" strokeLinecap="round" />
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
