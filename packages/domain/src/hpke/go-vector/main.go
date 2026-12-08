// SPDX-License-Identifier: Apache-2.0

// The program that generated `hpke-xwing-vectors-testing.ts` §`GO_HPKE_XWING_AES256`
// (#3913, ADR 0109 D-3 item 3): an independent vector for the production suite
// 0x647a / 0x0001 / 0x0002, written by Go's own crypto/hpke, so the suite id
// and Nk the TypeScript code uses are checked against an implementation that
// shares none of its lines.
//
// Run with Go 1.26 or later, from this directory:
//
//	go run main.go > vector.json
//
// It prints one JSON object: the recipient's 32-byte seed and public key, the
// info, the enc of one encapsulation (random: Go draws it), the ciphertexts of
// the RFC 9180 Appendix A plaintext at sequence numbers 0 to 256 (the listed
// ones only), and five exports. The recipient side of the TypeScript code then
// opens every listed ciphertext at its sequence number and reproduces every
// export from the seed and enc alone.
package main

import (
	"crypto/hpke"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"runtime"
)

func main() {
	seed := make([]byte, 32)
	for i := range seed {
		seed[i] = byte(0x40 + i)
	}
	kem := hpke.MLKEM768X25519()
	sk, err := kem.NewPrivateKey(seed)
	check(err)
	pk := sk.PublicKey().Bytes()
	info := []byte("oyl-sealed-v2")
	enc, sender, err := hpke.NewSender(sk.PublicKey(), hpke.HKDFSHA256(), hpke.AES256GCM(), info)
	check(err)
	pt, _ := hex.DecodeString("4265617574792069732074727574682c20747275746820626561757479")
	listed := map[int]bool{0: true, 1: true, 2: true, 4: true, 255: true, 256: true}
	type encryption struct {
		Sequence int    `json:"sequence"`
		Aad      string `json:"aad"`
		Ct       string `json:"ct"`
	}
	var encryptions []encryption
	for seq := 0; seq <= 256; seq++ {
		aad := []byte(fmt.Sprintf("Count-%d", seq))
		ct, err := sender.Seal(aad, pt)
		check(err)
		if listed[seq] {
			encryptions = append(encryptions, encryption{seq, hex.EncodeToString(aad), hex.EncodeToString(ct)})
		}
	}
	type export struct {
		Context string `json:"exporterContext"`
		Length  int    `json:"length"`
		Value   string `json:"exportedValue"`
	}
	var exports []export
	for _, context := range []string{"", "\x00", "TestContext", "oyl response v1"} {
		for _, length := range []int{16, 32} {
			value, err := sender.Export(context, length)
			check(err)
			exports = append(exports, export{hex.EncodeToString([]byte(context)), length, hex.EncodeToString(value)})
		}
	}
	out := map[string]any{
		"generator":   "Go " + runtime.Version() + " crypto/hpke, packages/domain/src/hpke/go-vector/main.go",
		"kemId":       kem.ID(),
		"kdfId":       hpke.HKDFSHA256().ID(),
		"aeadId":      hpke.AES256GCM().ID(),
		"skRm":        hex.EncodeToString(seed),
		"pkRm":        hex.EncodeToString(pk),
		"info":        hex.EncodeToString(info),
		"enc":         hex.EncodeToString(enc),
		"pt":          hex.EncodeToString(pt),
		"encryptions": encryptions,
		"exports":     exports,
	}
	check(json.NewEncoder(os.Stdout).Encode(out))
}

func check(err error) {
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
