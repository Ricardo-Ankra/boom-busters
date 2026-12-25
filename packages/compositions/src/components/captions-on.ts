import { createContext } from 'react'

/**
 * Whether captions are drawn over what is playing (decision 576), so a graphic
 * uses the strip they would sit in when they are not. The master sets it from
 * its timeline. On when nothing says, the room every graphic had before.
 */
export const CaptionsOnContext = createContext(true)
