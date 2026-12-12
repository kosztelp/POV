'use strict';

/*
 * Tárhely-interfész. Minden adapter ezeket az aszinkron függvényeket adja:
 *
 *   listEvents()                          -> Event[]
 *   getEvent(id)                          -> Event | null
 *   createEvent(event)                    -> Event
 *   updateEvent(id, patch)                -> Event
 *   findEventByCode(code)                 -> Event | null
 *   getGuests(eventId)                    -> Guest[]  ({ device, name, email, createdAt, updatedAt })
 *   saveGuests(eventId, guests)           -> void
 *   deleteEvent(id)                       -> void  (Drive: a mappa a kukába kerül)
 *   countPhotosByDevice(eventId, device)  -> number
 *   hasPhoto(eventId, clientId)           -> boolean
 *   addPhoto(eventId, photo)              -> { id }
 *   listPhotos(eventId)                   -> Photo[]  ({ id, name, guestName, deviceId, createdAt })
 *   getPhoto(eventId, photoId)            -> { stream, mime } | null
 *   deletePhoto(eventId, photoId)         -> true | false (nem volt ilyen)
 *
 * Event: { id, title, maxShots, visibility: 'organizer'|'guests', active, askName, askEmail, preview, code?,
 *          createdAt, storageUrl? }
 */

const config = require('../config');

function createStorage(kind = config.storage) {
  switch (kind) {
    case 'local':
      if (process.env.VERCEL) {
        throw new Error('Vercelen nincs helyi lemez: állítsd be a STORAGE=gdrive környezeti változót.');
      }
      return require('./local').create(config.dataDir);
    case 'gdrive':
      return require('./gdrive').create(config.google);
    default:
      throw new Error(`Ismeretlen STORAGE érték: ${kind} (lehet: local, gdrive)`);
  }
}

module.exports = { createStorage };
