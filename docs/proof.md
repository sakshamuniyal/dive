# Dive on devnet: the record

Every round below ran on Solana devnet and MagicBlock's private rollup with program
[7zZyyVkyvWXLHQfah1sbQK6tTKETEoKPzUekEUNu79C](https://explorer.solana.com/address/7zZyyVkyvWXLHQfah1sbQK6tTKETEoKPzUekEUNu79C?cluster=devnet). Test tokens only. The page and `chain/results/` hold the full record of each round.

How to read the table:

- **Kind**: *bots* is six bots (`npm run round`). *solo* is one person and five bots. *friends* is a table shared by link. *own wallet*: a person paid the entry from their own wallet (a Wallet Standard wallet such as Phantom) and the payout went straight to it; their browser key still played the moves.
- **People**: how many seats people held. Bots, labelled as bots, held the rest.
- **Ticks**: quarter-seconds the round ran on the rollup (240 is 60 seconds).
- **Moves**: bot moves accepted by the program, out of those sent. Moves made by people are not counted here.
- **Replay**: scoring the round again from the seed and moves published at the bell (the same Rust rules, as WebAssembly) gives exactly the result the program stored.
- **Paid right**: every seat's payout in the payout transaction equals what that replay says, to the last unit.

| When (UTC) | Kind | People | Ticks | Moves | Replay | Paid right | Table | Payout |
|---|---|---|---|---|---|---|---|---|
| 2026-12-17 11:43 | bots | 0 | 244 | 726/726 | yes | yes | [H981vt…](https://explorer.solana.com/address/H981vtYHz9BoXpnvN6F2K8WUKunKtvGeuWCNgyNyydCc?cluster=devnet) | [2JdEir…](https://explorer.solana.com/tx/2JdEirJcMdSChviNhZraZVR9jphqWLZrQEovPrBn2Vexd5tukBKW9zLVCVVkGeqnZQSi7kZ8B9xDEDMkThMDjaog?cluster=devnet) |
| 2026-12-17 11:51 | solo | 1 | 240 | 595/595 | yes | yes | [1PTWZj…](https://explorer.solana.com/address/1PTWZjqotXoYWMfFY14QSXrMQ7vMtnxM3oAsTRRqia8?cluster=devnet) | [4SJRnU…](https://explorer.solana.com/tx/4SJRnUGvLqzqbKqjirwvXifppRPpBLWs8YUNQkHKAPH4L278nxGZdHEFMSJUcEeN4unJot2Cmxbdmxh4KsuzcyA?cluster=devnet) |
| 2026-12-17 12:22 | bots, idle² | 0 | 240 | – | yes | yes | [56ZVvB…](https://explorer.solana.com/address/56ZVvB4n2jHnoWPntqxcSsX3iAjxsjxETqouCBqcYwAw?cluster=devnet) | [2Eo4sU…](https://explorer.solana.com/tx/2Eo4sUvWuo9LJVGAyjDU7a4rq2sjDbe7GDfS15MrVWQAskUa1VvL7oLBgUZQ9VRQJVtgnYgfUBCEVYr1mdP7gTUD?cluster=devnet) |
| 2026-12-17 12:23 | bots | 0 | 240 | 714/714 | yes | yes | [2MccQQ…](https://explorer.solana.com/address/2MccQQkGZHx12ZYnzJRSjtaNARm2rHHRhy8uuTNDvjRk?cluster=devnet) | [2WKsQw…](https://explorer.solana.com/tx/2WKsQwe3Z1HAw16WfpJwjeMkGX6Y4Hp9NGw1XvyLhx1y9TjH11S8mPbrRqX39eEvuHmHpoGLd62fU8F7iascJhRS?cluster=devnet) |
| 2026-12-17 12:30 | bots, idle² | 0 | 240 | – | yes | yes | [ESNTGN…](https://explorer.solana.com/address/ESNTGNyhGxo1v5zcee4kRQcEMSbsvZUf6KpDA6PpZtTR?cluster=devnet) | [4XYm47…](https://explorer.solana.com/tx/4XYm47PnhFQWuVuJp8ir6P5qpU3vz9k7JT6FYwux4tzYdJDotFwxtveEyFrx96zwnxqfRod3eCswc1wjBND8QfDn?cluster=devnet) |
| 2026-12-17 12:42 | bots, idle² | 0 | 240 | – | yes | yes | [7PfvD3…](https://explorer.solana.com/address/7PfvD3WsxAkHNrocnjTS2F1cwGV97Gty2mk6X4eSLUb?cluster=devnet) | [o71q8Z…](https://explorer.solana.com/tx/o71q8ZrFg73K5FZs6GqUqupkLXqp6hmuos1icudgWJDjhLdAKBkCdeR1PZUSdqQTHYa4gK6xmaU1sxEVRgt6odQ?cluster=devnet) |
| 2026-12-17 12:45 | bots | 0 | 240 | 714/714 | yes | yes | [D6PThs…](https://explorer.solana.com/address/D6PThstsNneNfFFuQXVGv452XuRT8wNVjmPfoQiLX5e6?cluster=devnet) | [4Babyn…](https://explorer.solana.com/tx/4Babyn8WGWhJyc4faA6GnmSXZDP8gvB6R1rYPBFqRq93vnnuYxycfojJiaZZGaDBR4AC7q5r8r4ri7e52ZPH3WB?cluster=devnet) |
| 2026-12-19 10:09 | friends | 2 | 246 | 492/492 | yes | yes | [47QmP6…](https://explorer.solana.com/address/47QmP65eCwUrvqsDvSCaFn8vkHikXYhwhHNs6BnyTUwr?cluster=devnet) | [3uYGqH…](https://explorer.solana.com/tx/3uYGqHxkduoem2b1fzEVe75TJiGEW8K8nyhf3eQWNX61E1ckRMjWTn9CPQHBUEWmjQgRvw5Qa114Bqnvrj82kHex?cluster=devnet) |
| 2026-12-19 10:17 | friends | 1 | 240 | 600/600 | yes | yes¹ | [EisrpQ…](https://explorer.solana.com/address/EisrpQ9f1L9qFUWhSAdmP7bRQ5ACvSEW6a6y7YU1gMwu?cluster=devnet) | [4RzcYS…](https://explorer.solana.com/tx/4RzcYSwaHKvK9s15zMmu66QjeqUZ2ZUaE7mrACLjbrB6ggiJ9TL7H6KNBH9HZ7es8XoxFrfvbdBDBNoHeTnFyuqM?cluster=devnet) |
| 2026-12-19 10:18 | friends | 2 | 240 | 480/480 | yes | yes | [J8ujVo…](https://explorer.solana.com/address/J8ujVoAyonwf5zmwnR4QKcH4mbbEMj15yrA8aUENsfv2?cluster=devnet) | [4xzwLb…](https://explorer.solana.com/tx/4xzwLbXuYyeWSmmwLnrdKC3u9MSwpMKLBdheSrsdLdcLVBEn32hAxfVnH3i2M2h7GuNsjhYAgXLuU4NuUr4uXSDw?cluster=devnet) |
| 2026-12-19 10:27 | friends | 2 | 240 | 476/476 | yes | yes¹ | [4E3mwp…](https://explorer.solana.com/address/4E3mwpeKK54CkHo2zq1JCcGtapVtsqbAEgT2WhxcVe3L?cluster=devnet) | [4wXYKi…](https://explorer.solana.com/tx/4wXYKicu81gk7okgNvvKHC6NKYExbdjHxgmPLD9WyfRxjCMSHUHrSPdtE8mrMfu4TV992UxvArFjQxFrA46S8WXd?cluster=devnet) |
| 2026-12-19 10:29 | friends | 2 | 240 | 476/476 | yes | yes | [7RC4Qg…](https://explorer.solana.com/address/7RC4QgXaeokCEEhUhkCphQmRbg4Hxpfr6BG8s9ATBf5w?cluster=devnet) | [RqW3ZW…](https://explorer.solana.com/tx/RqW3ZW94L3tpnDxdDo6pUbDQN7ECvx8JhoV7cvtpZ9TicKUAgKFdscYpF2Pex2yu37Du6Vc9kZNke1cbqAFvuJJ?cluster=devnet) |
| 2026-12-19 10:32 | friends | 2 | 242 | 480/480 | yes | yes | [FJA4L4…](https://explorer.solana.com/address/FJA4L4e4Ub9c5RT4jFe8bpXrdk3SejzPGzBSg4zevY7H?cluster=devnet) | [4xNbiy…](https://explorer.solana.com/tx/4xNbiyN4c68ZP8sQR2zok1DtUwD2c9hj8N8aSG5mpZ69mFsVogXjPwJzPG93Rj2UBU9M9bDbC7Y65Cx6rn98oC62?cluster=devnet) |
| 2026-12-19 10:34 | solo | 1 | 240 | 595/595 | yes | yes | [4gWp2p…](https://explorer.solana.com/address/4gWp2p9iPfAZRPZ3kvQ9v3N2XoQpkfvFTz3M9BfLpg1f?cluster=devnet) | [4TyafT…](https://explorer.solana.com/tx/4TyafTCB2QrW3eA3Ex9EztZhbmcTG6C7mZYYip81o8bddBtoKNKx6TARLdrfEieDsE8AGM3TASCHJ8g9dx3dBng9?cluster=devnet) |
| 2026-12-21 16:05 | unfinished, stopped³ | 0 | – | – | – | refunded | [JANBYc…](https://explorer.solana.com/address/JANBYc2JKvo8P8vXX6Nxjhd4qHnHHudqEvA6qF51jxDQ?cluster=devnet) | [241qmH…](https://explorer.solana.com/tx/241qmHZk6L13LCydrjxYFsyvYM1nUuL7TivdCuMfHVgTQSEJM7mUHkDVcTBF2fos8Fg7ULEfZ18c7vv2s4i6CnnS?cluster=devnet) |
| 2026-12-21 19:40 | solo, stopped³ | 1 | – | – | – | refunded | [AKqxED…](https://explorer.solana.com/address/AKqxEDGmM1muRL9JXFctAESqRt7P9b4ru6jdeKTeCU7d?cluster=devnet) | [41ghRw…](https://explorer.solana.com/tx/41ghRwtSDME1gTfHd54k7H4HMpGdwE3vPX9GKT8yzBzrcL6fPYCrQHKYHQyF2D2n5WKULYxjs1WNeLRn22u17X3j?cluster=devnet) |
| 2026-12-21 19:40 | friends | 2 | 240 | 481/481 | yes | yes | [4sAiFM…](https://explorer.solana.com/address/4sAiFMVKkUo1WbBQQdWdiBu9zZXcPGQbgUDMvtvaX2xV?cluster=devnet) | [3csc2P…](https://explorer.solana.com/tx/3csc2PZ2Bk3Pbc2LxqKU9WysphyFA9FS99DrkbQY9b9tN8xwyMf7zk3K9xsRSiRegKxbwfhKZsFBtv82UcKVdz1X?cluster=devnet) |
| 2026-12-21 20:34 | solo, own wallet | 1 | 240 | 595/595 | yes | yes | [9WYH54…](https://explorer.solana.com/address/9WYH54vtedUzH9n3mP7gW9HwrHN1xyCXgApaoC44bqQm?cluster=devnet) | [45Tdjv…](https://explorer.solana.com/tx/45Tdjvue6ChEVDqPVWfmEK49m8LnupZThewJicAVnSiVChCXMYY7ZFMqKMLPUNNW5DiexPgdqrfiupRkEmcWxia9?cluster=devnet) |
| 2026-12-21 20:36 | solo, own wallet, stopped³ | 1 | – | – | – | refunded | [FeDZ1Q…](https://explorer.solana.com/address/FeDZ1QHG12hoU3CFsRmQwXHviC932EiEco65S9dGi9h5?cluster=devnet) | [3ZTrUz…](https://explorer.solana.com/tx/3ZTrUzoSGkLWfmX1RdFfh8CfDqSjZVVeYVEujDyoxQYSyCBrhy8qp6ACUc2K763BhPvcWgWhGAmyXwqY4kGJpVJw?cluster=devnet) |
| 2026-12-21 20:36 | solo, own wallet, stopped³ | 1 | – | – | – | refunded | [7GpsX7…](https://explorer.solana.com/address/7GpsX7nKSghNSp5wJtCHwRonX6D1kTt2pDW7q1U1vZJ8?cluster=devnet) | [W4vQju…](https://explorer.solana.com/tx/W4vQjufV69dKLcCpsQJ4dbzLxd8PgwwpgNujXEdjJqZZnPn2y5sv1Zvr1NZWx8RtLcaxRmuYyK8FDEKZiiuQsde?cluster=devnet) |
| 2026-12-21 20:39 | friends, own wallet | 2 | 240 | 480/480 | yes | yes | [3WspDJ…](https://explorer.solana.com/address/3WspDJT4rMb6V1hRe8H6pcGyMonzdXMeQExC6B9Ct57N?cluster=devnet) | [XS8EDR…](https://explorer.solana.com/tx/XS8EDRkBokG1E5KPSSauQLZ1EyF6Zw3vDXZ8V7roaWEkRnwJRVRptEPKmNndKf1EmaisBUWeSt6g2aAMAExQy4B?cluster=devnet) |
| 2026-12-21 21:05 | solo | 1 | 240 | 595/595 | yes | yes | [DoaZX9…](https://explorer.solana.com/address/DoaZX9JETJBsuFH8kt8eBJHHMBcTu5MX7bRBaQBgeyjp?cluster=devnet) | [3LyMRT…](https://explorer.solana.com/tx/3LyMRTZyJCaAsLfwspnykJKMpHszpL1MdaydAxGVSusBiTWFEgQL7feURDFuvSg1J6PHQmkakNmvgQAdavbRsqgh?cluster=devnet) |

¹ The first check compared bot wallet balances before and after, and another table using the same bot wallets settled at the same time. Checked again from the payout transaction itself: right to the unit. The first result is kept in the record.

² A test table whose bots made no moves, run while chasing a stalled round.

³ Stopped before play. The payout column links the `refund` that returned every entry once the program allowed it. The keeper restarted (a redeploy) before the round began, which dropped the timer that would have refunded it; the next run found the table on Solana and refunded it. The `start` transaction was dropped (5ABYyU…) while testing the keeper on a container held to Render’s free limits; fixed since by resending dropped transactions. Nobody joined: the person never sent their join (in testing, an entry turned down in the wallet, or one asked for and left unsigned), so the bots’ entries went back.

- **Refund** (refund-1797508443955.json): a table whose round never finished. The program refused `refund` before its 20-minute timeout, then returned every entry exactly: yes. Table [5jTroy…](https://explorer.solana.com/address/5jTroyMhsMd5L3Wz3TXY8KMJEbPHMJLhHWtBQ1QGG9LQ?cluster=devnet), refund [4raB3Z…](https://explorer.solana.com/tx/4raB3ZzM7xSSkm5VbVxwrs2EcCiKaoKuLjkDNkoJ8iJTQJ3HucopnX9sX7RvPAnbWHj38wr1JHGPP14ABL2aHR4C?cluster=devnet).

## Check one yourself

1. Open a payout transaction: the program moves the tokens from the table's vault to each seat's token account. Only the program can move them: the vault belongs to the table's pot, an account only the program can sign for.
2. Open the table account: after the bell it holds the seed, every input and the final hands, so anyone can replay the round.
3. Or play one: the results screen replays your round in the browser and links its payout.
