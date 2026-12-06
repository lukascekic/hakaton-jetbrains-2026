// Trap ".let": runs the block and returns its result; nothing closes the reader.
import java.io.File
import java.io.IOException
import java.io.Reader

fun Reader.isOpen(): Boolean = try {
    ready()
    true
} catch (e: IOException) {
    false
}

fun tempFile(): File {
    val file = File.createTempFile("proof", ".txt")
    file.writeText("kotlin")
    file.deleteOnExit()
    return file
}

fun main() {
    val reader = tempFile().reader()
    val c = reader.let { it.read() }
    println("${c.toChar()} open=${reader.isOpen()}")
}
