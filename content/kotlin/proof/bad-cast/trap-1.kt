// Trap "as": the unchecked cast throws for a dog.
open class Animal
class Cat : Animal() { fun meow() = println("meow") }
class Dog : Animal()

fun speak(a: Animal) {
    (a as Cat).meow()
}

fun main() {
    speak(Cat())
    speak(Dog())
}
