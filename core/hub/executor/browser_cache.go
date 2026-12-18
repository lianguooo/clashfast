package executor

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"errors"

	"github.com/metacubex/bbolt"
)

// This private bucket is separate from the user-accessible /storage endpoint.
// Its random key is never sent to the extension. Losing the cache invalidates
// old bindings rather than matching a new node with the same display name.
var browserBucket = []byte("clashfast-browser-v3")

func browserSecret(db *bbolt.DB) ([]byte, error) {
	if db == nil {
		return nil, errors.New("browser cache unavailable")
	}
	key := make([]byte, sha256.Size)
	err := db.Update(func(tx *bbolt.Tx) error {
		bucket, err := tx.CreateBucketIfNotExists(browserBucket)
		if err != nil {
			return err
		}
		name := []byte("secret")
		if old := bucket.Get(name); old != nil {
			if len(old) != len(key) || bytes.Equal(old, key) {
				return errors.New("invalid browser cache")
			}
			copy(key, old)
			return nil
		}
		if _, err := rand.Read(key); err != nil {
			return err
		}
		return bucket.Put(name, key)
	})
	if err != nil {
		return nil, err
	}
	return key, nil
}

// Never retarget an old Browser SOCKS port to another node or mode, even
// after an ordinary core restart. An old Chrome profile may still refer to it.
// One two-byte key per port keeps this ledger bounded.
func claimBrowserPort(db *bbolt.DB, port int, input BrowserBinding) (bool, error) {
	var portKey [2]byte
	binary.BigEndian.PutUint16(portKey[:], uint16(port))
	owner := sha256.Sum256([]byte(input.Mode + "/" + input.ID))
	claimed := false
	err := db.Update(func(tx *bbolt.Tx) error {
		bucket := tx.Bucket(browserBucket)
		if bucket == nil {
			return errors.New("browser cache unavailable")
		}
		if old := bucket.Get(portKey[:]); old != nil {
			claimed = bytes.Equal(old, owner[:])
			return nil
		}
		claimed = true
		return bucket.Put(portKey[:], owner[:])
	})
	return claimed, err
}
