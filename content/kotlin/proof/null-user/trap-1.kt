// Trap "!!": asserts non-null and throws on a null user.
class User(val name: String)

fun findUser(id: Int): User? = if (id == 1) User("Ana") else null

fun main() {
    val user = findUser(2)
    println(user!!.name)
}
