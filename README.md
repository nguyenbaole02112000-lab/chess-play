# Chess

A browser-based chess game with local two-player play, a Stockfish bot, and online rooms. Enter a name to get started; the name is saved in your browser on this device.

To play with a friend, choose **Play → Online**, create a room, and share the room code. Your friend can join from the same website. Both players need an internet connection. Online rooms use PeerJS Cloud for signaling and a direct WebRTC connection; some networks may prevent the connection.

Stockfish analysis and move annotations are approximate and can be turned off. See [THIRD_PARTY.md](THIRD_PARTY.md) for third-party licenses.

The bot sometimes chooses a random legal move to make mistakes: often on **Easy**, less on **Medium**, and rarely on **Hard**. The analysis panel remains independent of the bot difficulty.
